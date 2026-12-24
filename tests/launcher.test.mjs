// Tests launcher.mjs with a fake server, fake packages and a fake password helper.
// Nothing here reads or writes Windows Credential Manager, or contacts a mail server.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = mkdtempSync(path.join(os.tmpdir(), "irg-launcher-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));

// Returns a made-up password that names the credential it was asked for.
const FAKE_HELPER = `param([string]$Target)
switch ($env:FAKE_HELPER_MODE) {
  'missing' { [Console]::Error.WriteLine("credential '$Target' not found in Windows Credential Manager"); exit 2 }
  'garbage' { [Console]::Out.Write('not base64!'); exit 0 }
  'nothing' { exit 0 }
}
$value = 'made-up-' + [char]0xE9 + '-for-' + $Target
[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($value)))
`;

// Reports what it can see while loading, and again once the launcher has finished.
const FAKE_SERVER = `
const report = (when) => process.stdout.write(JSON.stringify({
  when,
  password: process.env.IMAP_READONLY_GUARD_PASSWORD ?? null,
  config: process.env.IMAP_MCP_CONFIG ?? null,
}) + "\\n");
report("loading");
setTimeout(() => report("later"), 200);
`;

const SAFE_FILES = ["LICENSE", "package.json", "lib/errors.js", "lib/smtp-connection/http-proxy-client.js"];

function put(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function makeCopy(name, { imapflow = "1.4.0", mailFiles = SAFE_FILES } = {}) {
  const dir = path.join(ROOT, name);
  mkdirSync(path.join(dir, "launcher"), { recursive: true });
  copyFileSync(path.join(RELEASE, "launcher", "launcher.mjs"), path.join(dir, "launcher", "launcher.mjs"));
  put(path.join(dir, "launcher", "read-credential.ps1"), FAKE_HELPER);
  put(path.join(dir, "imap-mcp", "package.json"), '{"type":"module"}');
  put(path.join(dir, "imap-mcp", "build", "index.js"), FAKE_SERVER);
  const modules = path.join(dir, "imap-mcp", "node_modules");
  if (imapflow) put(path.join(modules, "imapflow", "package.json"), JSON.stringify({ version: imapflow }));
  for (const f of mailFiles) put(path.join(modules, "nodemailer", ...f.split("/")), "{}");
  return dir;
}

function run(dir, extraEnv = {}) {
  const env = {
    SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: ROOT, TMP: ROOT,
    USERPROFILE: path.join(dir, "home"), APPDATA: path.join(dir, "home"), LOCALAPPDATA: path.join(dir, "home"),
    ...extraEnv,
  };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(dir, "launcher", "launcher.mjs")], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function assertRefused(result, reason) {
  assert.equal(result.code, 1);
  assert.match(result.stderr, reason);
  assert.equal(result.stdout, "", "the server must not have loaded");
}

describe("launcher", { concurrency: 4 }, () => {
  test("gives the server the password, then removes it, and never prints it", async () => {
    const dir = makeCopy("ok");
    const { code, stdout, stderr } = await run(dir);
    assert.equal(code, 0, stderr);
    // Every line on stdout comes from the fake server, so the launcher wrote none.
    const [loading, later, ...rest] = stdout.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(rest.length, 0);
    assert.equal(loading.when, "loading");
    assert.equal(loading.password, "made-up-\u00e9-for-imap-readonly-guard");
    assert.equal(later.when, "later");
    assert.equal(later.password, null);
    assert.doesNotMatch(stderr, /made-up/);
  });

  test("uses its own config folder unless told otherwise", async () => {
    const dir = makeCopy("config");
    const [byDefault, chosen] = await Promise.all([run(dir), run(dir, { IMAP_MCP_CONFIG: "D:\\chosen.yaml" })]);
    const configOf = (r) => JSON.parse(r.stdout.split("\n")[0]).config;
    assert.equal(configOf(byDefault), path.join(dir, "home", ".config", "imap-readonly-guard", "config.yaml"));
    assert.equal(configOf(chosen), "D:\\chosen.yaml");
  });

  test("can read a differently named credential", async () => {
    const { stdout } = await run(makeCopy("target"), { IMAP_MCP_CREDENTIAL_TARGET: "another-name" });
    assert.equal(JSON.parse(stdout.split("\n")[0]).password, "made-up-\u00e9-for-another-name");
  });

  test("refuses a different IMAP library version", async () => {
    assertRefused(await run(makeCopy("version", { imapflow: "1.4.1" })), /imapflow is 1\.4\.1, audited version is 1\.4\.0/);
  });

  test("refuses when mail-sending code is back", async () => {
    const mailFiles = [...SAFE_FILES, "lib/nodemailer.js", "lib/smtp-transport/index.js"];
    assertRefused(await run(makeCopy("smtp", { mailFiles })), /2 unexpected file\(s\) in node_modules\/nodemailer/);
  });

  test("refuses when it can't check the packages", async () => {
    assertRefused(await run(makeCopy("no-imapflow", { imapflow: null })), /could not check server dependencies \(ENOENT\)/);
    assertRefused(await run(makeCopy("no-nodemailer", { mailFiles: [] })), /could not check server dependencies \(ENOENT\)/);
  });

  test("refuses when the password is missing or unreadable", async () => {
    const dir = makeCopy("password");
    const [missing, garbage, nothing] = await Promise.all(
      ["missing", "garbage", "nothing"].map((mode) => run(dir, { FAKE_HELPER_MODE: mode }))
    );
    assertRefused(missing, /exit 2\): credential 'imap-readonly-guard' not found/);
    assertRefused(garbage, /unexpected output/);
    assertRefused(nothing, /unexpected output/);
  });
});
