import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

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

export function createApp(getLesson, publicOrigin) {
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

    if (request.method !== "POST" || request.url !== "/api/lesson") {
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

    let size = 0;
    const chunks = [];
    try {
      for await (const chunk of request) {
        size += chunk.length;
        if (size <= 4096) chunks.push(chunk);
      }
    } catch (error) {
      console.error("Could not read lesson request:", error);
      if (!response.destroyed) json(response, 400, { error: "Could not read the request." });
      return;
    }
    if (size > 4096) {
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

    try {
      const answer = await getLesson(body.topic.trim());
      if (typeof answer !== "string" || !answer.trim()) throw new Error("Copilot returned no response.");
      json(response, 200, { answer });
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
  const client = new CopilotClient({
    mode: "coding-agent",
    github,
    runtime: RuntimeConnection.forInProcess({
      baseDirectory: fileURLToPath(new URL(".copilot-runtime/", import.meta.url)),
    }),
  });
  try {
    await client.start();
    const auth = await client.getAuthStatus();
    if (!auth.isAuthenticated) throw new Error("Copilot is not signed in.");

    const server = createApp(async (topic) => {
      const session = await client.createSession({
        model: "auto",
        tools: { availableTools: [] },
        skills: { enabled: false },
        instructions: { skipCustomInstructions: true },
        hooks: { enableRepositoryHooks: false },
      });
      try {
        const result = await session.sendAndWait({
          prompt: `Explain this C++ topic in plain English. Include a short example and explain it step by step.\n\nTopic: ${topic}`,
        }, 120000);
        return result?.data.content;
      } finally {
        await session.disconnect();
      }
    }, publicOrigin);

    server.on("error", async (error) => {
      console.error("Server failed:", error);
      const errors = await client.stop();
      if (errors.length) console.error("Copilot cleanup errors:", errors);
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
        const errors = await client.stop();
        if (errors.length) {
          console.error("Copilot cleanup errors:", errors);
          process.exitCode = 1;
        }
      });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    console.error("Could not start Copilot:", error);
    const errors = await client.stop();
    if (errors.length) console.error("Copilot cleanup errors:", errors);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
