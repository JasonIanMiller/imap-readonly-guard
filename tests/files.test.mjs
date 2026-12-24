// Checks the patch file and the two PowerShell scripts without storing or reading a password.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PATCH = path.join(RELEASE, "patches", "imap-mcp-readonly.patch");
const ROOT = mkdtempSync(path.join(os.tmpdir(), "irg-files-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));

function powershell(args, extraEnv = {}) {
  const exe = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return spawnSync(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: ROOT, TMP: ROOT,
      USERPROFILE: ROOT, APPDATA: ROOT, LOCALAPPDATA: ROOT, ...extraEnv,
    },
  });
}

describe("patch", () => {
  const bytes = readFileSync(PATCH);
  const text = bytes.toString("utf8");

  test("matches the checksum in the README", () => {
    const readme = readFileSync(path.join(RELEASE, "README.md"), "utf8");
    assert.ok(readme.includes(createHash("sha256").update(bytes).digest("hex")));
  });

  test("allows no IMAP command that changes a mailbox", () => {
    const list = text.match(/ALLOWED_COMMANDS: ReadonlySet<string> = new Set\(\[([\s\S]*?)\]\)/)[1];
    const allowed = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(allowed.includes("EXAMINE") && allowed.includes("UID FETCH"));
    const writes = /^(UID )?(SELECT|STORE|COPY|MOVE|EXPUNGE|CLOSE|APPEND|CREATE|DELETE|RENAME|SUBSCRIBE|UNSUBSCRIBE|SETMETADATA|SETACL|DELETEACL|SETQUOTA)$/;
    assert.deepEqual(allowed.filter((c) => writes.test(c)), []);
  });

  test("removes both tools that write to a mailbox", () => {
    for (const name of ["flag-message", "unflag-message"]) {
      assert.ok(text.includes(`diff --git a/src/tools/${name}.ts b/src/tools/${name}.ts\ndeleted file mode`));
    }
  });
});

describe("password scripts", () => {
  for (const name of ["read-credential.ps1", "set-credential.ps1"]) {
    test(`${name} has no syntax errors`, () => {
      const result = powershell(
        ["-Command", "$t = $null; $e = $null; [void][Management.Automation.Language.Parser]::ParseFile($env:CHECK_FILE, [ref]$t, [ref]$e); $e.Count"],
        { CHECK_FILE: path.join(RELEASE, "launcher", name) }
      );
      assert.equal(result.stdout.trim(), "0", result.stderr);
    });
  }

  test("set-credential.ps1 stores nothing when nobody can answer its prompts", () => {
    const file = path.join(RELEASE, "launcher", "set-credential.ps1");
    for (const args of [[], ["-User", "sample@example.com"]]) {
      const result = powershell(["-File", file, "-Target", "irg-test-never-stored", ...args]);
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.stdout, /Stored credential/);
    }
  });

  test("set-credential.ps1 refuses an empty password", () => {
    const result = powershell(
      ["-Command", ". $env:CHECK_FILE; Write-GenericCredential -Target 'irg-test-never-stored' -User 'sample@example.com' -Secret (New-Object Security.SecureString)"],
      { CHECK_FILE: path.join(RELEASE, "launcher", "set-credential.ps1") }
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /empty secret/);
  });
});
