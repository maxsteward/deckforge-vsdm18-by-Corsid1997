import fs from "node:fs";
import path from "node:path";
import { describeBinary } from "./binary.js";

export function isInside(root, candidate) {
  const base = path.resolve(root);
  const target = path.resolve(candidate);
  return target === base || target.startsWith(base + path.sep);
}

export function toPosix(value) {
  return value.replace(/\\/g, "/");
}

export function isJavaScript(relPath) {
  return /\.(c|m)?js$/i.test(relPath);
}

export function isHtml(relPath) {
  return /\.html?$/i.test(relPath);
}

export function isPython(relPath) {
  return /\.py$/i.test(relPath);
}

function readPackageType(startDir, root) {
  let dir = path.resolve(startDir);
  const limit = path.resolve(root);
  while (isInside(limit, dir) || dir === limit) {
    const packagePath = path.join(dir, "package.json");
    if (fs.existsSync(packagePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(packagePath, "utf8"));
        return parsed && parsed.type === "module";
      } catch {
        return false;
      }
    }
    if (dir === limit) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return false;
}

export function isEsm(absPath, pluginRoot) {
  const ext = path.extname(absPath).toLowerCase();
  if (ext === ".mjs") return true;
  if (ext === ".cjs") return false;
  if (readPackageType(path.dirname(absPath), pluginRoot)) return true;
  const head = fs.readFileSync(absPath, "utf8").slice(0, 800);
  return /^\s*import\s/m.test(head);
}

/**
 * Classify one manifest code path.
 */
export function classifyEntry(pluginRoot, relPath) {
  const rel = toPosix(relPath);
  const abs = path.resolve(pluginRoot, ...rel.split("/"));
  if (!isInside(pluginRoot, abs)) {
    return { relPath: rel, absolute: abs, kind: "escape" };
  }
  if (!fs.existsSync(abs)) {
    return { relPath: rel, absolute: abs, kind: "missing" };
  }
  if (isJavaScript(rel)) {
    return { relPath: rel, absolute: abs, kind: "js", esm: isEsm(abs, pluginRoot) };
  }
  if (isHtml(rel)) return { relPath: rel, absolute: abs, kind: "html" };
  if (isPython(rel)) return { relPath: rel, absolute: abs, kind: "python" };

  const fd = fs.openSync(abs, "r");
  try {
    const head = Buffer.alloc(4096);
    const bytes = fs.readSync(fd, head, 0, head.length, 0);
    const binary = describeBinary(head.subarray(0, bytes));
    if (binary.kind === "script") return { relPath: rel, absolute: abs, kind: "script", binary };
    if (binary.kind === "pe" || binary.kind === "macho" || binary.kind === "macho-fat" || binary.kind === "elf") {
      return { relPath: rel, absolute: abs, kind: "native", binary };
    }
    return { relPath: rel, absolute: abs, kind: "other", binary };
  } finally {
    fs.closeSync(fd);
  }
}

export function fieldEntry(manifest, field) {
  const value = manifest[field];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
