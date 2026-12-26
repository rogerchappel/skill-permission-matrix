import type { ScanResult, SkillPermissionRow } from "./types.js";

export function renderJson(result: ScanResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}

export function renderMarkdown(result: ScanResult): string {
  const header = [
    "# Skill Permission Matrix",
    "",
    `Root: \`${result.root}\``,
    `Skills: ${result.summary.skillCount}`,
    `Warnings: ${result.summary.warningCount}`,
    "",
    "| Skill | Tools | Writes | Network | Approval | Warnings |",
    "| --- | --- | --- | --- | --- | --- |"
  ];
  const rows = result.rows.map(renderRow);
  return `${[...header, ...rows].join("\n")}\n`;
}

function renderRow(row: SkillPermissionRow): string {
  return [
    cell(`${row.name}<br><code>${row.path}</code>`),
    cell(row.tools.join(", ") || "none declared"),
    cell(row.filesystemWrites.length ? summarize(row.filesystemWrites) : "none found"),
    cell(row.networkClaims.length ? summarize(row.networkClaims) : "none found"),
    cell(row.approvalRequirements.length ? summarize(row.approvalRequirements) : "missing"),
    cell(row.warnings.join("; ") || "none")
  ].join(" | ").replace(/^/, "| ").replace(/$/, " |");
}

function summarize(values: string[]): string {
  return values.slice(0, 2).map((value) => value.length > 80 ? `${value.slice(0, 77)}...` : value).join("<br>");
}

function cell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, "<br>");
}


export function renderSarif(result: ScanResult): string {
  const rules = [...new Set(result.rows.flatMap((row) => row.warnings))].sort();
  const ruleIds = new Map(rules.map((warning, index) => [warning, `SPM${String(index + 1).padStart(3, "0")}`]));
  const results = result.rows.flatMap((row) => row.warnings.map((warning) => ({
    ruleId: ruleIds.get(warning)!,
    level: "warning",
    message: { text: warning },
    locations: [{ physicalLocation: { artifactLocation: { uri: row.path } } }]
  })));
  return `${JSON.stringify({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "skill-permission-matrix", rules: rules.map((warning) => ({ id: ruleIds.get(warning)!, shortDescription: { text: warning } })) } },
      results
    }]
  }, null, 2)}\n`;
}
