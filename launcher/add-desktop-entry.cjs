// Adds the "imap-readonly-guard" MCP server entry to Claude Desktop's config file.
// Run it yourself from a normal PowerShell window AFTER quitting Claude Desktop
// (tray icon > Quit). Claude Desktop rewrites this file from memory while it runs,
// so an edit made while it is open is lost.
//
//   node launcher\add-desktop-entry.cjs ["path to claude_desktop_config.json"]
//
// It backs the file up first, inserts one block of text after the opening brace, changes
// no existing key, and checks the result. It contains and handles no secret.
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const { execFileSync } = require("child_process");

const NAME = "imap-readonly-guard";
const DEFAULT_CONFIG = path.join(
  process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"),
  "Claude", "claude_desktop_config.json"
);
const ENTRY = {
  command: process.execPath,
  args: [path.join(__dirname, "launcher.mjs")],
  env: { IMAP_MCP_CONFIG: path.join(os.homedir(), ".config", "imap-readonly-guard", "config.yaml") },
};

const argv = process.argv.slice(2);
const skipRunningCheck = argv.includes("--no-running-check"); // for tests on a copy only
const file = argv.find((a) => !a.startsWith("--")) ?? DEFAULT_CONFIG;
const stop = (msg) => {
  console.error(msg);
  process.exit(1);
};

if (!skipRunningCheck) {
  // Any process named "claude" counts, wherever it is installed. That includes Claude Code.
  const ps = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const count = execFileSync(
    ps,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
      "@(Get-Process -Name claude -ErrorAction SilentlyContinue).Count"],
    { encoding: "ascii" }
  ).trim();
  if (count !== "0") {
    stop(`Claude is still running (${count} processes). Quit Claude Desktop from the tray icon (Quit), close any Claude Code session, wait a few seconds, and run this again. Nothing was changed.`);
  }
}

if (!fs.existsSync(file)) {
  stop(`No config file at ${file}. In Claude Desktop, Settings > Developer > Edit Config shows where it is; give that path to this script. Nothing was changed.`);
}
const before = fs.readFileSync(file, "utf8");
const parsedBefore = JSON.parse(before);
if ("mcpServers" in parsedBefore) {
  try {
    assert.deepStrictEqual(parsedBefore.mcpServers[NAME], ENTRY);
    console.log(`The "${NAME}" entry is already present and correct. Nothing was changed.`);
    process.exit(0);
  } catch {
    stop(`The config already has an "mcpServers" section without the expected "${NAME}" entry. Not editing it. Nothing was changed.`);
  }
}

const nl = before.includes("\r\n") ? "\r\n" : "\n";
if (!before.startsWith("{" + nl)) stop("The config file does not start as expected. Nothing was changed.");

const d = new Date();
const p2 = (n) => String(n).padStart(2, "0");
const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
const backup = path.join(path.dirname(file), `claude_desktop_config.backup-${stamp}.json`);
fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
if (fs.readFileSync(backup, "utf8") !== before) stop("The backup does not match the original. Nothing was changed.");

// JSON.stringify produces the escaped form; indent to match the file's two-space style.
const block = JSON.stringify({ mcpServers: { [NAME]: ENTRY } }, null, 2)
  .split("\n")
  .slice(1, -1) // drop the outer braces
  .join(nl) + ",";

const after = "{" + nl + block + nl + before.slice(1 + nl.length);
const parsedAfter = JSON.parse(after);
for (const k of Object.keys(parsedBefore)) assert.deepStrictEqual(parsedAfter[k], parsedBefore[k]);
assert.deepStrictEqual(Object.keys(parsedAfter).sort(), [...Object.keys(parsedBefore), "mcpServers"].sort());
assert.deepStrictEqual(parsedAfter.mcpServers, { [NAME]: ENTRY });
if (!after.endsWith(before.slice(1 + nl.length))) stop("Unexpected result. Nothing was changed.");
if (fs.readFileSync(file, "utf8") !== before) stop("The config file changed while this ran. Nothing was changed; run it again.");

fs.writeFileSync(file, after);
const check = JSON.parse(fs.readFileSync(file, "utf8"));
for (const k of Object.keys(parsedBefore)) assert.deepStrictEqual(check[k], parsedBefore[k]);
assert.deepStrictEqual(check.mcpServers, { [NAME]: ENTRY });

console.log(`Added the "${NAME}" entry. Existing settings are unchanged.`);
console.log(`Backup: ${backup}`);
for (const p of [ENTRY.command, ENTRY.args[0], ENTRY.env.IMAP_MCP_CONFIG]) {
  console.log(`${fs.existsSync(p) ? "found  " : "MISSING"} ${p}`);
}
console.log("You can start Claude Desktop now.");
