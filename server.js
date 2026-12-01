import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CopilotClient, RuntimeConnection, ToolSet } from "@microsoft/copilot-sdk";
import { createLessonStore, databaseErrorCode } from "./lesson-store.js";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
]);

function json(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

export function getServerConfig(env = process.env) {
  const portValue = env.PORT ?? "3000";
  if (!/^\d+$/.test(portValue) || Number(portValue) < 1 || Number(portValue) > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  let publicOrigin;
  if (env.APP_ORIGIN !== undefined) {
    let url;
    try {
      url = new URL(env.APP_ORIGIN);
    } catch {
      throw new Error("APP_ORIGIN must be an HTTPS origin without a path.");
    }
    if (url.protocol !== "https:" || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash ||
        (env.APP_ORIGIN !== url.origin && env.APP_ORIGIN !== `${url.origin}/`)) {
      throw new Error("APP_ORIGIN must be an HTTPS origin without a path.");
    }
    publicOrigin = url.origin;
  }
  return {
    port: Number(portValue),
    host: publicOrigin ? "0.0.0.0" : "127.0.0.1",
    publicOrigin,
  };
}

export function getCopilotAuth(publicOrigin, env = process.env) {
  const token = env.COPILOT_GITHUB_TOKEN;
  if (token !== undefined && (!token || /\s/.test(token))) {
    throw new Error("COPILOT_GITHUB_TOKEN must be nonempty and contain no whitespace.");
  }
  if (publicOrigin && !token) {
    throw new Error("COPILOT_GITHUB_TOKEN is required when APP_ORIGIN is set.");
  }
  return token ? { token, useLoggedInUser: false } : undefined;
}

export function allowLessonPermission(request) {
  if (request.kind !== "mcp" || request.serverName !== "web-fetch" ||
      request.toolName !== "web-fetch-fetch" || request.managedApprovalRequired ||
      typeof request.args?.url !== "string") {
    return { kind: "reject" };
  }
  try {
    const url = new URL(request.args.url);
    if (url.protocol === "https:" && ["en.cppreference.com", "learn.microsoft.com"].includes(url.hostname) &&
        !url.port && !url.username && !url.password) {
      return { kind: "approve-once" };
    }
  } catch {
    // Invalid URLs are rejected below.
  }
  return { kind: "reject" };
}

export async function getSourcedLesson(client, topic) {
  const [instructions, template] = await Promise.all([
    readFile(new URL("./.github/copilot-instructions.md", import.meta.url), "utf8"),
    readFile(new URL("./.github/skills/lesson-producers/assets/lesson-template.md", import.meta.url), "utf8"),
  ]);
  const session = await client.createSession({
    model: "auto",
    workingDirectory: fileURLToPath(new URL("./.copilot-runtime/", import.meta.url)),
    enableConfigDiscovery: false,
    tools: { availableTools: new ToolSet().addBuiltIn("skill").addMcp("web-fetch-fetch") },
    skills: {
      enabled: true,
      directories: [fileURLToPath(new URL("./.github/skills/lesson-producers/", import.meta.url))],
    },
    instructions: { skipCustomInstructions: true },
    systemMessage: { mode: "append", content: instructions },
    hooks: { enableRepositoryHooks: false },
    permissions: { onRequest: allowLessonPermission },
    mcp: {
      servers: {
        "web-fetch": {
          command: process.execPath,
          args: [fileURLToPath(new URL("./fetch-server.js", import.meta.url))],
          tools: ["fetch"],
        },
      },
    },
  });
  try {
    const diagnostics = await session.rpc.skills.reload();
    if (diagnostics.errors.length) throw new Error(`Could not load lesson skill: ${diagnostics.errors.join("; ")}`);
    const skills = (await session.rpc.skills.list()).skills;
    if (!skills.some((skill) => skill.name === "produce-quality-Lesson-file" && skill.enabled && skill.source === "custom")) {
      throw new Error("The lesson skill is not available.");
    }
    for (const skill of skills) {
      if (skill.enabled && skill.name !== "produce-quality-Lesson-file") {
        await session.rpc.skills.disable({ name: skill.name });
      }
    }

    const pending = new Map();
    const fetched = new Set();
    session.on((event) => {
      if (event.type === "tool.execution_start" && event.data.mcpServerName === "web-fetch" &&
          event.data.mcpToolName === "fetch" && typeof event.data.arguments?.url === "string") {
        pending.set(event.data.toolCallId, event.data.arguments.url);
      } else if (event.type === "tool.execution_complete" && pending.has(event.data.toolCallId)) {
        if (event.data.success) fetched.add(pending.get(event.data.toolCallId));
        pending.delete(event.data.toolCallId);
      }
    });
    const result = await session.sendAndWait({
      prompt: `Use the produce-quality-Lesson-file skill in application draft-only mode.
Find and fetch relevant C++ references from learn.microsoft.com, starting with
https://learn.microsoft.com/en-us/cpp/cpp/cpp-language-reference if needed.
You may also use en.cppreference.com. Cite only URLs you successfully fetched.
If you cannot retrieve a suitable source, explain the failure rather than inventing sources.
Follow this lesson template:\n${template}\n\nTopic: ${topic}`,
    }, 120000);
    const answer = result?.data.content;
    const invoked = (await session.rpc.skills.getInvoked()).skills;
    if (!invoked.some((skill) => skill.name === "produce-quality-Lesson-file")) {
      throw new Error("Copilot did not use the lesson skill.");
    }
    const citations = typeof answer === "string"
      ? (answer.match(/https?:\/\/[^\s<>)\]"']+/g) ?? []).map((url) => url.replace(/[.,;:!?]+$/, ""))
      : [];
    if (!citations.length || citations.some((url) => !fetched.has(url))) {
      throw new Error("Copilot did not return a lesson citing a successfully fetched source.");
    }
    return answer;
  } finally {
    await session.disconnect();
  }
}

export function createApp(getLesson, publicOrigin, saveLesson) {
  const publicHost = publicOrigin ? new URL(publicOrigin).host : undefined;
  const server = createServer(async (request, response) => {
    const expectedHost = publicHost ?? `127.0.0.1:${server.address().port}`;
    if (request.headers.host !== expectedHost) {
      json(response, 403, { error: "Invalid host." });
      return;
    }

    if (request.method === "GET" && assets.has(request.url)) {
      const [file, type] = assets.get(request.url);
      try {
        const content = await readFile(new URL(`./ui/${file}`, import.meta.url));
        response.writeHead(200, { "Content-Type": type, "X-Content-Type-Options": "nosniff" });
        response.end(content);
      } catch (error) {
        console.error("Could not read UI asset:", error);
        json(response, 500, { error: "Could not load the application." });
      }
      return;
    }

    if (request.method !== "POST" || !["/api/lesson", "/api/lessons"].includes(request.url)) {
      json(response, 404, { error: "Not found." });
      return;
    }
    if (request.headers.origin !== (publicOrigin ?? `http://${expectedHost}`)) {
      json(response, 403, { error: "Invalid request origin." });
      return;
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
      json(response, 415, { error: "Expected JSON." });
      return;
    }

    const saving = request.url === "/api/lessons";
    const maxSize = saving ? 262144 : 4096;
    let size = 0;
    const chunks = [];
    try {
      for await (const chunk of request) {
        size += chunk.length;
        if (size <= maxSize) chunks.push(chunk);
      }
    } catch (error) {
      console.error("Could not read lesson request:", error);
      if (!response.destroyed) json(response, 400, { error: "Could not read the request." });
      return;
    }
    if (size > maxSize) {
      json(response, 413, { error: "Request is too large." });
      return;
    }

    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      json(response, 400, { error: "Invalid JSON." });
      return;
    }
    if (!body || typeof body.topic !== "string" || !body.topic.trim() || body.topic.trim().length > 500) {
      json(response, 400, { error: "Enter a topic between 1 and 500 characters." });
      return;
    }

    if (saving) {
      if (body.approved !== true || typeof body.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id) ||
          typeof body.content !== "string" || !body.content.trim() || body.content.length > 50000) {
        json(response, 400, { error: "Approve a nonempty lesson of at most 50,000 characters." });
        return;
      }
      if (!saveLesson) {
        json(response, 503, { error: "Lesson saving is not configured." });
        return;
      }
      try {
        const inserted = await saveLesson({ id: body.id, topic: body.topic.trim(), content: body.content });
        if (!inserted) {
          json(response, 409, { error: "This lesson was already saved." });
          return;
        }
        json(response, 201, { saved: true });
      } catch (error) {
        console.error("Lesson database save failed:", databaseErrorCode(error));
        json(response, 503, { error: "Could not save the lesson. Check the server terminal for details." });
      }
      return;
    }

    try {
      const answer = await getLesson(body.topic.trim());
      if (typeof answer !== "string" || !answer.trim()) throw new Error("Copilot returned no response.");
      json(response, 200, { answer, draftId: randomUUID() });
    } catch (error) {
      console.error("Copilot request failed:", error);
      json(response, 502, { error: "Copilot could not complete the request. Check the server terminal for details." });
    }
  });
  return server;
}

async function main() {
  const { port, host, publicOrigin } = getServerConfig();
  const github = getCopilotAuth(publicOrigin);
  const store = process.env.DATABASE_URL === undefined ? undefined : createLessonStore(process.env.DATABASE_URL);
  const client = new CopilotClient({
    mode: "coding-agent",
    github,
    runtime: RuntimeConnection.forInProcess({
      baseDirectory: fileURLToPath(new URL(".copilot-runtime/", import.meta.url)),
    }),
  });
  async function stop() {
    if (store) {
      try {
        await store.close();
      } catch (error) {
        console.error("Lesson database cleanup failed:", databaseErrorCode(error));
        process.exitCode = 1;
      }
    }
    const errors = await client.stop();
    if (errors.length) {
      console.error("Copilot cleanup errors:", errors);
      process.exitCode = 1;
    }
  }
  try {
    await client.start();
    const auth = await client.getAuthStatus();
    if (!auth.isAuthenticated) throw new Error("Copilot is not signed in.");

    const server = createApp((topic) => getSourcedLesson(client, topic), publicOrigin, store?.save);

    server.on("error", async (error) => {
      console.error("Server failed:", error);
      await stop();
      process.exitCode = 1;
    });
    server.listen(port, host, () => {
      console.log(`Open ${publicOrigin ?? `http://127.0.0.1:${port}`} in your browser. Press Ctrl+C to stop.`);
    });
    let shuttingDown = false;
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      server.close(async () => {
        await stop();
      });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    console.error("Could not start Copilot:", error);
    await stop();
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
