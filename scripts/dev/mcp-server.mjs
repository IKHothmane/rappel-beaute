#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, ".agents/tooling.json"), "utf8"));
const name = process.argv[2];
const server = manifest.stdioServers[name];
if (!server) { console.error(`Unknown project MCP server: ${name || "(missing)"}`); process.exit(1); }
const useObscura = name === "playwright" && process.argv.includes("--obscura");
const serverArgs = useObscura ? ["--isolated"] : server.args;
if (process.argv.includes("--check")) {
  console.log(JSON.stringify({
    name, package: server.package, version: server.version, args: serverArgs,
    ...(useObscura && { browser: "obscura" }),
  }));
  process.exit(0);
}

// Pass the OS/runtime environment and only the credentials needed by the selected server.
const allowed = new Set(["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC", "ComSpec", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "TEMP", "TMP", "TMPDIR", "PROGRAMFILES", "PROGRAMFILES(X86)", "ProgramFiles", "ProgramFiles(x86)", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "LANG", "LC_ALL"]);
if (name === "context7") allowed.add("CONTEXT7_API_KEY");
if (name === "railway") for (const key of ["RAILWAY_TOKEN", "RAILWAY_API_TOKEN", "RAILWAY_AGENT_SESSION", "RAILWAY_CALLER"]) allowed.add(key);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key)));
env.NPM_CONFIG_UPDATE_NOTIFIER = "false";

let command = process.execPath;
let args;
const globalRailway = process.env.APPDATA && path.join(process.env.APPDATA, "npm/node_modules/@railway/cli");
if (name === "railway" && globalRailway && fs.existsSync(path.join(globalRailway,"package.json"))) {
  const pkg = JSON.parse(fs.readFileSync(path.join(globalRailway,"package.json"),"utf8"));
  const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.railway;
  if (!bin || pkg.version !== server.version) { console.error("Railway CLI version differs from the verified project version. Review .agents/tooling.json before updating."); process.exit(1); }
  args = [path.join(globalRailway,bin), ...server.args];
} else {
  const npmCandidates = [path.join(path.dirname(process.execPath),"node_modules/npm/bin/npx-cli.js"), "/usr/share/nodejs/npm/bin/npx-cli.js", "/usr/local/lib/node_modules/npm/bin/npx-cli.js"];
  const npx = npmCandidates.find(candidate => fs.existsSync(candidate));
  if (npx) args = [npx,"--yes",`${server.package}@${server.version}`,...serverArgs];
  else if (process.platform !== "win32") { command = "npx"; args = ["--yes",`${server.package}@${server.version}`,...serverArgs]; }
  else { console.error("Cannot locate npm's npx-cli.js next to Node. Repair the Node/npm installation."); process.exit(1); }
}

async function startObscura() {
  const executable = process.platform === "win32"
    ? path.join(env.LOCALAPPDATA ?? "", "Programs", "Obscura", "obscura.exe")
    : "obscura";
  if (process.platform === "win32" && (!env.LOCALAPPDATA || !fs.existsSync(executable))) {
    throw new Error("Obscura is missing under LOCALAPPDATA/Programs/Obscura.");
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rb-obscura-"));
  const readyFile = path.join(dir, "ready.json");
  const browser = spawn(executable, [
    "serve", "--host", "127.0.0.1", "--port", "0", "--ready-file", readyFile, "--quiet",
  ], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
  let failure;
  browser.once("error", error => { failure = error; });
  browser.once("exit", (code, signal) => {
    failure ??= new Error(`Obscura stopped (${code ?? signal}).`);
  });

  const stop = () => browser.kill();
  process.once("exit", stop);
  const interrupt = () => {
    failure ??= new Error("Obscura startup was interrupted.");
    stop();
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    const deadline = Date.now() + 10_000;
    while (!fs.existsSync(readyFile)) {
      if (failure) throw failure;
      if (Date.now() >= deadline) throw new Error("Obscura did not publish a CDP endpoint.");
      await delay(50);
    }
    if (failure) throw failure;
    const { host, port, websocket_path: socketPath } = JSON.parse(fs.readFileSync(readyFile, "utf8"));
    if (host !== "127.0.0.1" || !Number.isInteger(port) || port < 1 || port > 65535 ||
        typeof socketPath !== "string" || !socketPath.startsWith("/")) {
      throw new Error("Obscura published an invalid loopback CDP endpoint.");
    }
    return { browser, stop, endpoint: `ws://${host}:${port}${socketPath}` };
  } catch (error) {
    stop();
    throw error;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    fs.rmSync(readyFile, { force: true });
    fs.rmdirSync(dir);
  }
}

let obscura;
try {
  if (useObscura) {
    obscura = await startObscura();
    args.push("--cdp-endpoint", obscura.endpoint);
  }
  const child = spawn(command, args, { cwd: root, env, stdio: "inherit", windowsHide: true });
  child.on("error", error => {
    obscura?.stop();
    console.error(`[${name}] ${error.message}`);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    obscura?.stop();
    process.exitCode = code ?? (signal === "SIGTERM" ? 143 : 1);
  });
  obscura?.browser.once("exit", () => child.kill());
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
    child.kill(signal);
    obscura?.stop();
  });
} catch (error) {
  obscura?.stop();
  console.error(`[${name}] ${error.message}`);
  process.exitCode = 1;
}
