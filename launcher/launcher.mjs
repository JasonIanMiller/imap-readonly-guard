// Launcher for the read-only IMAP MCP server.
// Reads the mailbox password from Windows Credential Manager, places it in THIS process's
// environment only, then loads the server in-process. Nothing is written to stdout (stdout
// is the MCP JSON-RPC channel); diagnostics go to stderr and never include the secret.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TARGET = process.env.IMAP_MCP_CREDENTIAL_TARGET ?? "imap-readonly-guard";
const ENV_NAME = "IMAP_READONLY_GUARD_PASSWORD"; // config.yaml refers to this name
const SERVER_ENTRY = process.env.IMAP_MCP_SERVER_ENTRY ?? path.join(here, "..", "imap-mcp", "build", "index.js");
const POWERSHELL = path.join(
  process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows",
  "System32", "WindowsPowerShell", "v1.0", "powershell.exe"
);

// Without this the server would fall back to its own default, ~/.config/imap-mcp/config.yaml.
process.env.IMAP_MCP_CONFIG ??= path.join(homedir(), ".config", "imap-readonly-guard", "config.yaml");

const say = (msg) => process.stderr.write(`[imap-readonly-guard] ${msg}\n`);
const fail = (msg) => { say(msg); process.exit(1); };

// Refuse to start unless the server's dependencies are the audited ones: the IMAP library
// at the audited version, and the SMTP library it pulls in still stripped to inert files.
// An "npm install" or "npm ci" in the server folder silently undoes the strip.
const MODULES = path.join(path.dirname(SERVER_ENTRY), "..", "node_modules");
const AUDITED_IMAPFLOW = "1.4.0";
const NODEMAILER_ALLOWED = new Set([
  "LICENSE", "package.json", "lib/errors.js", "lib/smtp-connection/http-proxy-client.js",
]);
try {
  const version = JSON.parse(readFileSync(path.join(MODULES, "imapflow", "package.json"), "utf8")).version;
  if (version !== AUDITED_IMAPFLOW) fail(`refusing to start: imapflow is ${version}, audited version is ${AUDITED_IMAPFLOW}`);
  const root = path.join(MODULES, "nodemailer");
  const extra = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((f) => !NODEMAILER_ALLOWED.has(f));
  if (extra.length > 0) fail(`refusing to start: ${extra.length} unexpected file(s) in node_modules/nodemailer (mail-sending code may be present; strip it again, see README.md)`);
} catch (err) {
  fail(`refusing to start: could not check server dependencies (${err.code ?? err.name})`);
}

let encoded;
try {
  encoded = execFileSync(
    POWERSHELL,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-File", path.join(here, "read-credential.ps1"), "-Target", TARGET],
    { stdio: ["ignore", "pipe", "pipe"], encoding: "ascii", timeout: 30_000, windowsHide: true }
  ).trim();
} catch (err) {
  const lines = String(err.stderr ?? "").split(/\r?\n/).map((l) => l.trim());
  const detail = lines.find((l) => l && !l.startsWith("#< CLIXML") && !l.startsWith("<Objs")) || err.code || "no detail";
  fail(`could not read credential (exit ${err.status ?? "?"}): ${detail}`);
}

if (!/^[A-Za-z0-9+/]+=*$/.test(encoded)) fail("credential helper returned unexpected output");
const secret = Buffer.from(encoded, "base64").toString("utf8");
if (secret.length === 0) fail("credential is empty");

process.env[ENV_NAME] = secret;
say(`credential "${TARGET}" loaded (value not shown); starting server`);

try {
  await import(pathToFileURL(SERVER_ENTRY).href);
} finally {
  // The pinned server reads its config (and this variable) synchronously while the module
  // loads, so the variable is no longer needed once import() has settled.
  delete process.env[ENV_NAME];
}
