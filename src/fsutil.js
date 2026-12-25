import fs from "node:fs/promises";
import path from "node:path";
import { isInside } from "./entries.js";

async function copyEntry(src, dest, ctx) {
  const stat = await fs.lstat(src);
  if (stat.isSymbolicLink()) {
    const link = await fs.readlink(src);
    const resolved = path.resolve(path.dirname(src), link);
    const rel = path.relative(ctx.root, src);
    if (!isInside(ctx.root, resolved)) {
      ctx.warnings.push({
        code: "symlink-skipped",
        message: `Skipped symlink ${rel} because it points outside the plugin (${link}).`,
      });
      return;
    }
    let real = resolved;
    try {
      real = await fs.realpath(resolved);
    } catch {
      ctx.warnings.push({
        code: "symlink-skipped",
        message: `Skipped symlink ${rel} because its target does not exist (${link}).`,
      });
      return;
    }
    if (ctx.seen.has(real)) {
      ctx.warnings.push({
        code: "symlink-skipped",
        message: `Skipped symlink ${rel} because it repeats a directory that was already copied.`,
      });
      return;
    }
    const targetStat = await fs.stat(real);
    if (targetStat.isDirectory()) await copyTree(real, dest, ctx);
    else if (targetStat.isFile()) {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(real, dest);
      await fs.chmod(dest, targetStat.mode);
    }
    return;
  }

  if (stat.isDirectory()) {
    await copyTree(src, dest, ctx);
    return;
  }

  if (!stat.isFile()) {
    ctx.warnings.push({
      code: "file-skipped",
      message: `Skipped ${path.relative(ctx.root, src)} because it is not a regular file.`,
    });
    return;
  }

  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
  await fs.chmod(dest, stat.mode);
}

export async function copyTree(src, dest, ctx) {
  let real = src;
  try {
    real = await fs.realpath(src);
  } catch {
    real = path.resolve(src);
  }
  if (ctx.seen.has(real)) return;
  ctx.seen.add(real);

  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === ".DS_Store") continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    await copyEntry(from, to, ctx);
  }
}

export async function walkFiles(dir, visitor) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === ".git" || entry.name === "node_modules") {
        if (entry.name === "node_modules") await visitor(abs, { nodeModules: true });
        continue;
      }
      await walkFiles(abs, visitor);
    } else if (entry.isFile()) {
      await visitor(abs, { nodeModules: false });
    }
  }
}
