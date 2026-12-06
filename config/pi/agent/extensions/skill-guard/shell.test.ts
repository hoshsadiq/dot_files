import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fields, matchesCommand, ownedBy, splitTopLevel, walkShell } from "./shell.ts";

const commands = ["mise"];

function owns(text: string, cwd?: string): boolean {
  return ownedBy(commands, text, { cwd }) !== undefined;
}

describe("ownedBy", () => {
  const owned = [
    "mise run build",
    "mise install",
    "/usr/local/bin/mise ls",
    "MISE=x mise ls",
    "cd sub && mise run build",
    "mise ls | head",
    "bash -c 'mise run build'",
    'zsh -c "mise install"',
    "sh -ec 'mise x'",
    "sudo -u root mise x",
    "sudo env A=b mise x",
    "env -i mise x",
    "command mise ls",
    "nohup mise x",
    "time mise x",
    "xargs mise install",
    'eval "mise run build"',
    "echo $(mise ls)",
    "V=$(mise ls)",
    "M=mise; $M run",
    'M=mise; "${M}" run',
    '"m""ise" run',
    "m\\ise run",
    "cat <<< $(mise ls)",
  ];
  for (const text of owned) {
    it(`owns ${text}`, () => assert.equal(owns(text), true));
  }

  const unowned = [
    "npm run build",
    "echo mise",
    "cat mise.toml",
    'git commit -m "mise is great"',
    "echo 'mise run'",
    "printf '%s' mise",
    "# mise run build",
    "bash -c 'npm ci'",
    "misex run",
    "",
  ];
  for (const text of unowned) {
    it(`ignores ${text}`, () => assert.equal(owns(text), false));
  }

  it("reads a script the interpreter was given", () => {
    const dir = mkdtempSync(join(tmpdir(), "skill-guard-"));
    after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "run.sh"), "set -e\nmise run build\n");
    assert.equal(owns("./run.sh", dir), false);
    assert.equal(owns("bash ./run.sh", dir), true);
    assert.equal(owns("zsh run.sh", dir), true);
  });
});

describe("matchesCommand", () => {
  it("matches a bare command against any suffix", () => {
    assert.equal(matchesCommand("mise", ["mise"]), true);
    assert.equal(matchesCommand("mise", ["/usr/bin/mise", "run"]), true);
  });

  it("matches a subcommand only in front", () => {
    assert.equal(matchesCommand("mise run", ["mise", "run", "build"]), true);
    assert.equal(matchesCommand("mise run", ["mise", "install"]), false);
  });

  it("ignores a shorter command", () => {
    assert.equal(matchesCommand("mise run", ["mise"]), false);
  });
});

describe("walkShell", () => {
  it("splits unbalanced quotes without hanging", () => {
    assert.deepEqual(walkShell("echo 'unclosed"), [["echo", "unclosed"]]);
  });

  it("reports the command a wrapper runs, not the wrapper", () => {
    assert.deepEqual(walkShell("bash -c 'mise x'"), [["mise", "x"]]);
    assert.deepEqual(walkShell("sudo env A=b mise x"), [["mise", "x"]]);
  });
});

describe("parsing", () => {
  it("splits top-level operators only", () => {
    assert.deepEqual(splitTopLevel("a && b; c | d"), ["a", "b", "c", "d"]);
    assert.deepEqual(splitTopLevel("echo 'a && b'"), ["echo 'a && b'"]);
  });

  it("drops quotes and expands known variables", () => {
    assert.deepEqual(fields('"m"ise run'), ["mise", "run"]);
    assert.deepEqual(fields("$M run", new Map([["M", "mise"]])), ["mise", "run"]);
  });
});
