import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);

describe("cli", () => {
  it("prints help successfully", async () => {
    const { stdout, stderr } = await run("node", ["dist/src/cli.js", "--help"]);
    assert.match(stdout, /^Usage: skill-permission-matrix/);
    assert.equal(stderr, "");
  });

  it("runs the documented quickstart command", async () => {
    const readme = await readFile("README.md", "utf8");
    const command = readme.match(/^node (dist\/[^\s]+) (scan .+)$/m);
    assert.ok(command, "README quickstart must contain an executable node command");
    const { stdout } = await run("node", [command[1], ...command[2].split(" ")]);
    assert.match(stdout, /^# Skill Permission Matrix/m);
  });

  it("renders json from fixture skills", async () => {
    const { stdout } = await run("node", ["dist/src/cli.js", "scan", "fixtures/skills", "--format", "json"]);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.summary.skillCount, 4);
    assert.ok(parsed.summary.warningCount > 0);
  });

  it("does not report inline commands as unknown tools", async () => {
    const directory = await mkdtemp(join(tmpdir(), "skill-permission-matrix-tools-"));
    const skillDirectory = join(directory, "probe");
    await mkdir(skillDirectory);
    try {
      await writeFile(join(skillDirectory, "SKILL.md"), `# Probe

## Tools

- \`exec\`

## Validation

Run \`npm\` tests.
`);
      const { stdout } = await run("node", ["dist/src/cli.js", "scan", directory, "--format", "json"]);
      const [row] = JSON.parse(stdout).rows;
      assert.deepEqual(row.tools, ["exec"]);
      assert.ok(!row.warnings.includes("unknown tool: npm"));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reports approval coverage for every action in comma-separated lists", async () => {
    const partial = await run("node", ["dist/src/cli.js", "scan", "test/fixtures/action-scope/comma-separated-partial", "--format", "json"]);
    const approved = await run("node", ["dist/src/cli.js", "scan", "test/fixtures/action-scope/comma-separated-fully-approved", "--format", "json"]);
    const followOn = await run("node", ["dist/src/cli.js", "scan", "test/fixtures/action-scope/comma-follow-on-unapproved", "--format", "json"]);

    assert.ok(JSON.parse(partial.stdout).rows[0].warnings.includes("live-action language without approval requirement"));
    assert.ok(!JSON.parse(approved.stdout).rows[0].warnings.includes("live-action language without approval requirement"));
    assert.ok(JSON.parse(followOn.stdout).rows[0].warnings.includes("live-action language without approval requirement"));
  });

  it("does not carry approval across sentence boundaries", async () => {
    const partial = await run("node", ["dist/src/cli.js", "scan", "test/fixtures/action-scope/sentence-follow-on-unapproved", "--format", "json"]);
    const approved = await run("node", ["dist/src/cli.js", "scan", "test/fixtures/action-scope/sentence-separated-fully-approved", "--format", "json"]);

    assert.ok(JSON.parse(partial.stdout).rows[0].warnings.includes("live-action language without approval requirement"));
    assert.ok(!JSON.parse(approved.stdout).rows[0].warnings.includes("live-action language without approval requirement"));
  });

  it("does not report subject-prefixed prohibitions as external actions", async () => {
    const directory = await mkdtemp(join(tmpdir(), "skill-permission-matrix-negation-"));
    try {
      await writeFile(join(directory, "SKILL.md"), "# Prohibited actions\n\nThe skill does not publish packages or send messages.\n\n## Side-effect Boundaries\n\nThese actions are prohibited.\n");
      const { stdout } = await run("node", ["dist/src/cli.js", "scan", directory, "--format", "json"]);
      const [row] = JSON.parse(stdout).rows;
      assert.deepEqual(row.externalActions, []);
      assert.ok(!row.warnings.includes("live-action language without approval requirement"));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("does not report common packaged prohibition forms as external actions", async () => {
    const { stdout } = await run("node", ["dist/src/cli.js", "scan", "test/fixtures/action-scope/common-prohibitions", "--format", "json"]);
    const [row] = JSON.parse(stdout).rows;
    assert.deepEqual(row.externalActions, []);
    assert.ok(!row.warnings.includes("live-action language without approval requirement"));
  });

  it("renders markdown and writes output with documented options", async () => {
    const directory = await mkdtemp(join(tmpdir(), "skill-permission-matrix-cli-"));
    const outputPath = join(directory, "report.md");
    try {
      const { stdout } = await run("node", ["dist/src/cli.js", "scan", "fixtures/skills", "--format", "markdown", "--config", "fixtures/skill-permission-matrix.json", "--out", outputPath]);
      assert.equal(stdout, "");
      assert.match(await readFile(outputPath, "utf8"), /^# Skill Permission Matrix/m);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  for (const [name, cliArgs, diagnostic] of [
    ["unknown flags", ["--formt", "json"], "Unknown option: --formt"],
    ["missing --format values", ["--format"], "Missing value for --format"],
    ["missing --config values", ["--config"], "Missing value for --config"],
    ["missing --out values", ["--out"], "Missing value for --out"],
    ["duplicate options", ["--out", "one.md", "--out", "two.md"], "Option specified more than once: --out"],
    ["conflicting formats", ["--format", "json", "--format", "markdown"], "Option specified more than once: --format"],
  ] as const) {
    it(`rejects ${name} with usage exit`, async () => {
      await assert.rejects(run("node", ["dist/src/cli.js", "scan", "fixtures/skills", ...cliArgs]), (error: unknown) => {
        const failure = error as { code: number; stderr: string; stdout: string };
        assert.equal(failure.code, 2);
        assert.equal(failure.stdout, "");
        assert.ok(failure.stderr.startsWith(`${diagnostic}\nUsage:`));
        return true;
      });
    });
  }

  it("reports malformed config fields without an internal error", async () => {
    const root = await mkdtemp(join(tmpdir(), "permission-matrix-cli-config-"));
    try {
      const configPath = join(root, "config.json");
      await writeFile(configPath, JSON.stringify({ approvalPhrases: "approval" }));
      await assert.rejects(
        run("node", ["dist/src/cli.js", "scan", "fixtures/skills", "--config", configPath]),
        (error: unknown) => {
          assert.ok(error && typeof error === "object" && "stderr" in error);
          assert.equal((error as { stderr: string }).stderr, "Config field approvalPhrases must be an array of strings\n");
          return true;
        }
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("SARIF output", () => {
  it("maps fixture-backed warnings to SARIF 2.1.0 results and skill paths", async () => {
    const { stdout } = await run("node", ["dist/src/cli.js", "scan", "fixtures/skills", "--format", "sarif"]);
    const report = JSON.parse(stdout);
    assert.equal(report.version, "2.1.0");
    assert.equal(report.runs[0].tool.driver.name, "skill-permission-matrix");
    assert.ok(report.runs[0].results.length > 0);
    assert.ok(report.runs[0].results.every((result: { ruleId: string; locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }) =>
      /^SPM\d{3}$/.test(result.ruleId) && result.locations[0].physicalLocation.artifactLocation.uri.endsWith("SKILL.md")));
  });
});
