import fs from "node:fs/promises";
import path from "node:path";
import { unzipSync, zipSync } from "fflate";
import { isInside } from "./entries.js";

function safeJoin(root, rel) {
  const parts = rel.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) {
    throw new Error(`Archive entry escapes the plugin directory: ${rel}`);
  }
  const dest = path.resolve(root, ...parts);
  if (!isInside(root, dest)) {
    throw new Error(`Archive entry escapes the plugin directory: ${rel}`);
  }
  return dest;
}

export async function extractPluginArchive(buffer, destDir) {
  let entries;
  try {
    entries = unzipSync(new Uint8Array(buffer));
  } catch (error) {
    throw new Error(`Could not read the .streamDeckPlugin archive (${error.message}).`);
  }

  const files = Object.keys(entries)
    .map((name) => name.replace(/\\/g, "/"))
    .filter((name) => name && !name.includes("__MACOSX") && !name.endsWith("/"));
  const manifests = files.filter((name) => name.split("/").pop() === "manifest.json");
  if (manifests.length === 0) {
    throw new Error(
      "No manifest.json found in the archive. Expected a .sdPlugin folder inside the .streamDeckPlugin file.",
    );
  }
  manifests.sort((left, right) => left.split("/").length - right.split("/").length || left.length - right.length);
  const manifestRel = manifests[0];
  const root = manifestRel.slice(0, manifestRel.length - "manifest.json".length);

  const warnings = [];
  if (manifests.length > 1) {
    warnings.push({
      code: "archive-multiple-plugins",
      message: `The archive contains ${manifests.length} manifest.json files. Converted ${manifestRel}. The others were ignored.`,
    });
  }

  const selected = [];
  for (const [rawName, data] of Object.entries(entries)) {
    const name = rawName.replace(/\\/g, "/");
    if (!name || name.includes("__MACOSX") || name.endsWith("/") || !name.startsWith(root)) continue;
    const rel = name.slice(root.length);
    if (!rel) continue;
    selected.push({ target: safeJoin(destDir, rel), data });
  }

  await fs.mkdir(destDir, { recursive: true });
  for (const file of selected) {
    await fs.mkdir(path.dirname(file.target), { recursive: true });
    await fs.writeFile(file.target, file.data);
  }

  return { warnings, manifestCount: manifests.length };
}

async function listFiles(dir) {
  const files = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(abs)));
    else if (entry.isFile()) files.push(abs);
  }
  return files;
}

export async function zipPlugin(pluginDir, folderName) {
  const files = await listFiles(pluginDir);
  const entries = {};
  for (const abs of files) {
    const rel = path.relative(pluginDir, abs).split(path.sep).join("/");
    entries[`${folderName}/${rel}`] = new Uint8Array(await fs.readFile(abs));
  }
  return Buffer.from(zipSync(entries, { level: 9 }));
}
