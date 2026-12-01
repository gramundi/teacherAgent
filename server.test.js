import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { runInNewContext } from "node:vm";
import pg from "pg";
import { allowLessonPermission, createApp, getServerConfig, getCopilotAuth, getSourcedLesson } from "./server.js";
import { createLessonStore, databaseErrorCode } from "./lesson-store.js";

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
  const result = await response.json();
  assert.equal(result.answer, "Explanation: while loops");
  assert.match(result.draftId, /^[0-9a-f-]{36}$/);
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

test("validates the database connection without revealing credentials", () => {
  for (const url of ["", "not-a-url", "http://secret@example.com/db", "postgres://user:secret@evil.example/db"]) {
    assert.throws(() => createLessonStore(url), (error) =>
      error.message.includes("DATABASE_URL") && !error.message.includes("secret"));
  }
  assert.equal(databaseErrorCode({ code: "28P01" }), "28P01");
  assert.equal(databaseErrorCode({ message: "private details" }), "unknown error");
});

test("stores approved edits with parameterized queries and avoids duplicate inserts", async () => {
  const originalQuery = pg.Pool.prototype.query;
  const originalEnd = pg.Pool.prototype.end;
  const queries = [];
  let connectionString;
  pg.Pool.prototype.query = async function (sql, params) {
    connectionString = this.options.connectionString;
    queries.push({ sql, params });
    return { rowCount: queries.length === 2 ? 1 : 0 };
  };
  pg.Pool.prototype.end = async () => {};
  const store = createLessonStore("postgresql://user:password@project.neon.tech/db?sslmode=require");
  try {
    const lesson = { id: "550e8400-e29b-41d4-a716-446655440000", topic: "loops'; DROP TABLE x;", content: "My edited lesson" };
    assert.equal(await store.save(lesson), true);
    assert.equal(await store.save(lesson), false);
    assert.equal(queries.filter((query) => query.sql.startsWith("CREATE TABLE")).length, 1);
    assert.deepEqual(queries[1].params, [lesson.id, lesson.topic, lesson.content]);
    assert.ok(!queries[1].sql.includes(lesson.topic));
    assert.match(connectionString, /sslmode=verify-full/);
  } finally {
    await store.close();
    pg.Pool.prototype.query = originalQuery;
    pg.Pool.prototype.end = originalEnd;
  }
});

test("saves only approved lesson submissions and reports failures", async () => {
  const saved = [];
  let shouldFail = false;
  const app = createApp(async () => "draft", undefined, async (lesson) => {
    if (shouldFail) throw new Error("private database details");
    if (saved.some((item) => item.id === lesson.id)) return false;
    saved.push(lesson);
    return true;
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const appOrigin = `http://127.0.0.1:${app.address().port}`;
  const send = (path, body, requestOrigin = appOrigin) => fetch(`${appOrigin}${path}`, {
    method: "POST",
    headers: { Origin: requestOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  try {
    const draftResponse = await send("/api/lesson", { topic: " loops " });
    const { draftId } = await draftResponse.json();
    assert.equal(saved.length, 0);
    const approved = { id: draftId, topic: " loops ", content: "Edited lesson", approved: true };
    assert.equal((await send("/api/lessons", { ...approved, approved: false })).status, 400);
    assert.equal((await send("/api/lessons", { ...approved, content: "  " })).status, 400);
    assert.equal((await send("/api/lessons", { ...approved, content: "x".repeat(50001) })).status, 400);
    assert.equal((await send("/api/lessons", approved, "http://evil.example")).status, 403);
    assert.equal(saved.length, 0);
    assert.equal((await send("/api/lessons", approved)).status, 201);
    assert.deepEqual(saved, [{ id: draftId, topic: "loops", content: "Edited lesson" }]);
    assert.equal((await send("/api/lessons", approved)).status, 409);
    shouldFail = true;
    const failed = await send("/api/lessons", { ...approved, id: "550e8400-e29b-41d4-a716-446655440000" });
    assert.equal(failed.status, 503);
    assert.doesNotMatch(JSON.stringify(await failed.json()), /private database details/);
  } finally {
    await new Promise((resolve, reject) => app.close((error) => error ? reject(error) : resolve()));
  }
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

test("UI saves only after approval and preserves edited text on save failure", async () => {
  const source = await readFile(new URL("./ui/app.js", import.meta.url), "utf8");
  const html = await readFile(new URL("./ui/index.html", import.meta.url), "utf8");
  assert.match(html, /id="save-lesson"[\s\S]*id="save-status"[^>]*role="status"/);
  let submit;
  let save;
  let discard;
  const button = { disabled: false };
  const saveButton = { disabled: false, addEventListener: (event, handler) => { save = handler; } };
  const discardButton = { disabled: false, addEventListener: (event, handler) => { discard = handler; } };
  const form = {
    querySelector: () => button,
    addEventListener: (event, handler) => { submit = handler; },
  };
  const elements = {
    "#lesson-form": form,
    "#status": { textContent: "" },
    "#topic": { value: " loops " },
    "#lesson": { hidden: true },
    "#lesson-content": { value: "", disabled: false },
    "#save-lesson": saveButton,
    "#discard-lesson": discardButton,
    "#save-status": { textContent: "" },
  };
  let saveFail = false;
  let savedPayload;
  const fetchMock = async (url, options) => {
    if (url === "/api/lesson") {
      assert.deepEqual(JSON.parse(options.body), { topic: "loops" });
      assert.equal(button.disabled, true);
      return { ok: true, json: async () => ({ answer: "<script>not HTML</script>", draftId: "draft-id" }) };
    }
    assert.equal(url, "/api/lessons");
    assert.equal(elements["#save-status"].textContent, "Saving approved lesson...");
    savedPayload = JSON.parse(options.body);
    return saveFail
      ? { ok: false, status: 503, json: async () => ({ error: "Database unavailable" }) }
      : { ok: true, status: 201, json: async () => ({ saved: true }) };
  };
  runInNewContext(source, {
    document: { querySelector: (selector) => elements[selector] },
    fetch: fetchMock,
  });

  await submit({ preventDefault() {} });
  assert.equal(elements["#lesson-content"].value, "<script>not HTML</script>");
  assert.equal(elements["#lesson"].hidden, false);
  assert.equal(button.disabled, false);
  assert.equal(savedPayload, undefined);

  elements["#lesson-content"].value = " ";
  await save();
  assert.match(elements["#save-status"].textContent, /Enter a lesson/);
  assert.equal(savedPayload, undefined);

  elements["#lesson-content"].value = "My edited lesson";
  saveFail = true;
  await save();
  assert.match(elements["#save-status"].textContent, /Database unavailable/);
  assert.equal(elements["#lesson-content"].value, "My edited lesson");
  assert.equal(elements["#lesson-content"].disabled, false);
  assert.deepEqual(savedPayload, { id: "draft-id", topic: "loops", content: "My edited lesson", approved: true });

  saveFail = false;
  await save();
  assert.match(elements["#save-status"].textContent, /saved/);
  assert.equal(saveButton.disabled, true);
  assert.equal(elements["#lesson-content"].disabled, true);
  discard();
  assert.equal(elements["#lesson"].hidden, true);
  assert.equal(elements["#save-status"].textContent, "");
  assert.equal(button.disabled, false);
});
