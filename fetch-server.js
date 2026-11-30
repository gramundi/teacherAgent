// launch the mcp server for fetching content
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const executable = process.platform === "win32"
  ? fileURLToPath(new URL("./.venv/Scripts/mcp-server-fetch.exe", import.meta.url))
  : fileURLToPath(new URL("./.venv/bin/mcp-server-fetch", import.meta.url));
const env = { PYTHONIOENCODING: "utf-8" };
for (const name of ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "WINDIR", "TEMP", "TMP"]) {
  if (process.env[name]) env[name] = process.env[name];
}
const child = spawn(executable, [
  "--no-readability-js", "--allowed-hosts", "en.cppreference.com", "learn.microsoft.com",
], { env, stdio: "inherit" });
child.on("error", (error) => {
  console.error("Could not start web-fetch:", error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`web-fetch stopped by ${signal}.`);
    process.exitCode = 1;
  } else {
    process.exitCode = code;
  }
});
