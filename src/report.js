export function dedupeItems(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = `${item.code}\0${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

export function formatReport(report) {
  const lines = [];
  const title = report.plugin?.name || report.input || "plugin";
  lines.push(`${report.ok ? "Converted" : "Failed"}: ${title}`);
  if (report.plugin?.uuid) lines.push(`UUID: ${report.plugin.uuid}`);
  if (report.outputFolder) lines.push(`Folder: ${report.outputFolder}`);
  if (report.outputPackage) lines.push(`Zip: ${report.outputPackage}`);
  if (report.outputInstaller) lines.push(`Installer: ${report.outputInstaller}`);
  lines.push("");

  const section = (heading, entries) => {
    if (!entries?.length) return;
    lines.push(`${heading}:`);
    for (const entry of entries) lines.push(`  - ${entry.message}`);
    lines.push("");
  };

  section("Changes", report.changes);
  section("Notes", report.notes);
  if (report.warnings?.length) {
    lines.push(`Warnings (${report.warnings.length}):`);
    for (const warning of report.warnings) lines.push(`  - [${warning.code}] ${warning.message}`);
    lines.push("");
  } else {
    lines.push("Warnings: none");
    lines.push("");
  }

  if (report.error) {
    lines.push(`Error: ${report.error}`);
    lines.push("");
  }
  return lines.join("\n");
}
