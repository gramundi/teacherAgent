import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { runInNewContext } from "node:vm";
import { allowLessonPermission, createApp, getServerConfig, getCopilotAuth, getSourcedLesson } from "./server.js";

let server;
let origin;
const received = [];

before(async () => {
  server = createApp(async (topic) => {
    received.push(topic);
    if (topic === "fail") throw new Error("test failure");
    return `Explanation: ${topic}`;
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function post(body, headers = {}) {
  return fetch(`${origin}/api/lesson`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", ...headers },
    body,
  });
}

test("serves the UI and sends a trimmed topic to the agent", async () => {
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="lesson-form"/);
  const response = await post(JSON.stringify({ topic: "  while loops  " }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: "Explanation: while loops" });
  assert.equal(received.at(-1), "while loops");
});

test("rejects invalid requests without calling the agent", async () => {
  const count = received.length;
  for (const [body, headers, status] of [
    ["{", {}, 400],
    [JSON.stringify({ topic: "   " }), {}, 400],
    [JSON.stringify({ topic: "x".repeat(501) }), {}, 400],
    [JSON.stringify({ topic: "x".repeat(5000) }), {}, 413],
    [JSON.stringify({ topic: "loop" }), { Origin: "http://example.com" }, 403],
    [JSON.stringify({ topic: "loop" }), { "Content-Type": "text/plain" }, 415],
  ]) {
    const response = await post(body, headers);
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(received.length, count);
});

test("reports agent failures without exposing internal details", async () => {
  const response = await post(JSON.stringify({ topic: "fail" }));
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /Check the server terminal/);
});

test("validates server configuration and keeps local defaults", () => {
  assert.deepEqual(getServerConfig({}), { host: "127.0.0.1", port: 3000, publicOrigin: undefined });
  assert.deepEqual(getServerConfig({ APP_ORIGIN: "https://app.example.com/", PORT: "8080" }), {
    host: "0.0.0.0", port: 8080, publicOrigin: "https://app.example.com",
  });
  for (const value of ["", "http://app.example.com", "https://app.example.com/path",
    "https://user:pass@app.example.com", "https://app.example.com?x=1"]) {
    assert.throws(() => getServerConfig({ APP_ORIGIN: value }), /APP_ORIGIN/);
  }
  for (const value of ["0", "65536", "3000x", ""]) {
    assert.throws(() => getServerConfig({ PORT: value }), /PORT/);
  }
});

test("cloud mode requires an explicit Copilot token and disables credential fallback", () => {
  assert.equal(getCopilotAuth(undefined, {}), undefined);
  assert.throws(() => getCopilotAuth("https://app.example.com", {}), /COPILOT_GITHUB_TOKEN is required/);
  for (const token of ["", " ", "token\n"]) {
    assert.throws(() => getCopilotAuth("https://app.example.com", { COPILOT_GITHUB_TOKEN: token }), /COPILOT_GITHUB_TOKEN/);
  }
  assert.deepEqual(getCopilotAuth("https://app.example.com", { COPILOT_GITHUB_TOKEN: "test-token" }), {
    token: "test-token", useLoggedInUser: false,
  });
});

test("only permits the configured fetch tool to access the C++ reference host", () => {
  const request = {
    kind: "mcp", serverName: "web-fetch", toolName: "web-fetch-fetch",
    args: { url: "https://en.cppreference.com/w/cpp/language/if" },
  };
  assert.deepEqual(allowLessonPermission(request), { kind: "approve-once" });
  assert.deepEqual(allowLessonPermission({
    ...request, args: { url: "https://learn.microsoft.com/en-us/cpp/cpp/while-statement-cpp" },
  }), { kind: "approve-once" });
  for (const change of [
    { kind: "shell" },
    { serverName: "other" },
    { toolName: "other" },
    { managedApprovalRequired: true },
    { args: { url: "http://en.cppreference.com/" } },
    { args: { url: "https://en.cppreference.com.evil.example/" } },
    { args: { url: "https://learn.microsoft.com.evil.example/" } },
    { args: { url: "http://169.254.169.254/" } },
    { args: { url: "https://user:pass@en.cppreference.com/" } },
    { args: { url: "not a URL" } },
  ]) {
    assert.deepEqual(allowLessonPermission({ ...request, ...change }), { kind: "reject" });
  }
});

test("requires the lesson skill and citations from successful fetches", async () => {
  const source = "https://en.cppreference.com/w/cpp/language/if";
  let eventHandler;
  let disconnected = false;
  let disabled;
  let options;
  let success = true;
  let invoked = true;
  let answer = `Lesson: ${source}`;
  const session = {
    rpc: { skills: {
      reload: async () => ({ errors: [], warnings: [] }),
      list: async () => ({ skills: [
        { name: "produce-quality-Lesson-file", enabled: true, source: "custom" },
        { name: "unrelated", enabled: true },
      ] }),
      disable: async ({ name }) => { disabled = name; },
      getInvoked: async () => ({ skills: invoked ? [{ name: "produce-quality-Lesson-file" }] : [] }),
    } },
    on: (handler) => { eventHandler = handler; },
    sendAndWait: async () => {
      eventHandler({ type: "tool.execution_start", data: {
        toolCallId: "1", mcpServerName: "web-fetch", mcpToolName: "fetch", arguments: { url: source },
      } });
      eventHandler({ type: "tool.execution_complete", data: { toolCallId: "1", success } });
      return { data: { content: answer } };
    },
    disconnect: async () => { disconnected = true; },
  };
  const client = { createSession: async (config) => { options = config; return session; } };
  assert.equal(await getSourcedLesson(client, "if statements"), answer);
  assert.equal(disabled, "unrelated");
  assert.equal(disconnected, true);
  assert.deepEqual(options.tools.availableTools.toArray(), ["builtin:skill", "mcp:web-fetch-fetch"]);
  assert.deepEqual(options.mcp.servers["web-fetch"].tools, ["fetch"]);
  assert.equal(options.hooks.enableRepositoryHooks, false);

  success = false;
  disconnected = false;
  await assert.rejects(getSourcedLesson(client, "if statements"), /successfully fetched source/);
  assert.equal(disconnected, true);
  success = true;
  answer += " https://en.cppreference.com/not-fetched";
  await assert.rejects(getSourcedLesson(client, "if statements"), /successfully fetched source/);
  invoked = false;
  await assert.rejects(getSourcedLesson(client, "if statements"), /did not use the lesson skill/);
});

test("cloud requests require the configured host and HTTPS origin", async () => {
  let calls = 0;
  const cloud = createApp(async (topic) => {
    calls++;
    return `Explanation: ${topic}`;
  }, "https://app.example.com");
  await new Promise((resolve) => cloud.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${cloud.address().port}`;
  try {
    const request = (path, method, host, requestOrigin) => new Promise((resolve, reject) => {
      const req = httpRequest(`${endpoint}${path}`, {
        method,
        headers: { Host: host, Origin: requestOrigin, "Content-Type": "application/json" },
      }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      });
      req.on("error", reject);
      req.end(method === "POST" ? JSON.stringify({ topic: "loops" }) : undefined);
    });
    assert.equal(await request("/", "GET", "app.example.com", "https://app.example.com"), 200);
    assert.equal(await request("/api/lesson", "POST", "app.example.com", "https://app.example.com"), 200);
    assert.equal(await request("/api/lesson", "POST", "evil.example.com", "https://app.example.com"), 403);
    assert.equal(await request("/api/lesson", "POST", "app.example.com", "http://app.example.com"), 403);
    assert.equal(await request("/api/lesson", "POST", "app.example.com", "https://evil.example.com"), 403);
    assert.equal(calls, 1);
  } finally {
    await new Promise((resolve, reject) => cloud.close((error) => error ? reject(error) : resolve()));
  }
});

test("UI displays agent output as text and reports request failures", async () => {
  const source = await readFile(new URL("./ui/app.js", import.meta.url), "utf8");
  let submit;
  const button = { disabled: false };
  const form = {
    querySelector: () => button,
    addEventListener: (event, handler) => { submit = handler; },
  };
  const elements = {
    "#lesson-form": form,
    "#status": { textContent: "" },
    "#topic": { value: " loops " },
    "#lesson": { hidden: true },
    "#lesson-content": { textContent: "" },
  };
  let fail = false;
  const fetchMock = async (url, options) => {
    assert.equal(url, "/api/lesson");
    assert.deepEqual(JSON.parse(options.body), { topic: "loops" });
    assert.equal(button.disabled, true);
    return fail
      ? { ok: false, json: async () => ({ error: "Agent unavailable" }) }
      : { ok: true, json: async () => ({ answer: "<script>not HTML</script>" }) };
  };
  runInNewContext(source, {
    document: { querySelector: (selector) => elements[selector] },
    fetch: fetchMock,
  });

  await submit({ preventDefault() {} });
  assert.equal(elements["#lesson-content"].textContent, "<script>not HTML</script>");
  assert.equal(elements["#lesson"].hidden, false);
  assert.equal(button.disabled, false);

  fail = true;
  await submit({ preventDefault() {} });
  assert.match(elements["#status"].textContent, /Agent unavailable/);
  assert.equal(elements["#lesson"].hidden, true);
  assert.equal(button.disabled, false);
});
