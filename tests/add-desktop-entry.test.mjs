// Tests add-desktop-entry.cjs on made-up config files in a temporary folder.
// The home and app-data folders are redirected, so your real Claude config is never touched.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(RELEASE, "launcher", "add-desktop-entry.cjs");
const ROOT = mkdtempSync(path.join(os.tmpdir(), "irg-desktop-"));
after(() => rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const SAMPLE = '{\n  "theme": "dark",\n  "nested": { "keep": [1, 2, 3] }\n}\n';

function setUp(name, text) {
  const home = path.join(ROOT, name);
  const folder = path.join(home, "Claude");
  mkdirSync(folder, { recursive: true });
  const config = path.join(folder, "claude_desktop_config.json");
  if (text !== undefined) writeFileSync(config, text);
  return { home, folder, config };
}

function run(home, ...args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: ROOT, TMP: ROOT,
      USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    },
  });
}

function assertUntouched({ folder, config }, text) {
  assert.equal(readFileSync(config, "utf8"), text);
  assert.deepEqual(readdirSync(folder), ["claude_desktop_config.json"], "no backup expected");
}

describe("add-desktop-entry", () => {
  for (const [label, text] of [["LF", SAMPLE], ["CRLF", SAMPLE.replaceAll("\n", "\r\n")]]) {
    test(`adds one entry, keeps everything else, and backs up first (${label})`, () => {
      const s = setUp(`add-${label}`, text);
      const result = run(s.home, "--no-running-check"); // also proves the default location
      assert.equal(result.status, 0, result.stderr);

      const after = readFileSync(s.config, "utf8");
      const { mcpServers, ...others } = JSON.parse(after);
      assert.deepEqual(others, JSON.parse(text));
      assert.deepEqual(mcpServers, {
        "imap-readonly-guard": {
          command: process.execPath,
          args: [path.join(RELEASE, "launcher", "launcher.mjs")],
          env: { IMAP_MCP_CONFIG: path.join(s.home, ".config", "imap-readonly-guard", "config.yaml") },
        },
      });
      assert.ok(after.endsWith(text.slice(text.indexOf('  "theme"'))), "the original text is kept as it was");
      if (label === "CRLF") assert.doesNotMatch(after, /[^\r]\n/);

      const backups = readdirSync(s.folder).filter((f) => f.includes(".backup-"));
      assert.equal(backups.length, 1);
      assert.equal(readFileSync(path.join(s.folder, backups[0]), "utf8"), text);
    });
  }

  test("a second run changes nothing", () => {
    const s = setUp("twice", SAMPLE);
    run(s.home, "--no-running-check");
    const once = readFileSync(s.config, "utf8");
    const again = run(s.home, "--no-running-check");
    assert.equal(again.status, 0);
    assert.match(again.stdout, /already present and correct/);
    assert.equal(readFileSync(s.config, "utf8"), once);
  });

  test("accepts a config file somewhere else", () => {
    const s = setUp("elsewhere");
    const other = path.join(s.home, "other.json");
    writeFileSync(other, SAMPLE);
    assert.equal(run(s.home, other, "--no-running-check").status, 0);
    assert.ok(JSON.parse(readFileSync(other, "utf8")).mcpServers["imap-readonly-guard"]);
  });

  test("leaves a config that already has other servers alone", () => {
    const text = '{\n  "mcpServers": { "other": { "command": "x" } }\n}\n';
    const s = setUp("others", text);
    const result = run(s.home, "--no-running-check");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /already has an "mcpServers" section/);
    assertUntouched(s, text);
  });

  test("leaves a config with an unexpected layout alone", () => {
    const s = setUp("layout", "{}");
    const result = run(s.home, "--no-running-check");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /does not start as expected/);
    assertUntouched(s, "{}");
  });

  test("says so when there is no config file", () => {
    const s = setUp("none");
    const result = run(s.home, "--no-running-check");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No config file at .*Nothing was changed/);
    assert.deepEqual(readdirSync(s.folder), []);
  });

  test("refuses while a program named claude is running, wherever it is installed", async () => {
    const s = setUp("running", SAMPLE);
    // A harmless stand-in: a copy of Node named claude.exe that only waits.
    const fake = path.join(s.home, "claude.exe");
    copyFileSync(process.execPath, fake);
    const child = spawn(fake, ["-e", "console.log('up'); setTimeout(() => {}, 60000)"], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      await new Promise((resolve, reject) => {
        child.stdout.once("data", resolve);
        child.once("error", reject);
      });
      const result = run(s.home);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Claude is still running/);
      assertUntouched(s, SAMPLE);
    } finally {
      const gone = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await gone;
    }
  });
});
