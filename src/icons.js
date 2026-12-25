import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { TARGET } from "./constants.js";
import { isInside, toPosix } from "./entries.js";

async function fileExists(absolute) {
  try {
    const stat = await fs.stat(absolute);
    return stat.isFile();
  } catch {
    return false;
  }
}

/**
 * Elgato icon paths usually omit the extension and can have an @2x sibling.
 * Prefer SVG, then the @2x raster (more detail to downscale), then the 1x file.
 */
export async function resolveIcon(root, spec) {
  const normalized = toPosix(spec.trim());
  const ext = path.posix.extname(normalized);
  const base = ext ? normalized.slice(0, -ext.length) : normalized;
  const candidates = [];
  if (!ext) {
    candidates.push(
      `${base}.svg`,
      `${base}@2x.png`,
      `${base}@2x.jpg`,
      `${base}@2x.jpeg`,
      `${base}@2x.webp`,
      `${base}.png`,
      `${base}.jpg`,
      `${base}.jpeg`,
      `${base}.webp`,
      `${base}.gif`,
    );
  } else {
    candidates.push(`${base}@2x${ext}`, normalized);
    if (ext.toLowerCase() !== ".svg") candidates.push(`${base}.svg`);
  }

  for (const relative of candidates) {
    const absolute = path.resolve(root, ...relative.split("/"));
    if (!isInside(root, absolute)) continue;
    if (await fileExists(absolute)) return { absolute, relative };
  }
  return null;
}

export function outputRelative(sourceRelative) {
  const posix = toPosix(sourceRelative);
  const ext = path.posix.extname(posix);
  let base = ext ? posix.slice(0, -ext.length) : posix;
  base = base.replace(/@2x$/i, "");
  return `m18-icons/${base}.png`;
}

export async function rasterizeIcon(sourceAbs, destAbs) {
  const meta = await sharp(sourceAbs, { animated: true, density: 300 }).metadata();
  await fs.mkdir(path.dirname(destAbs), { recursive: true });
  await sharp(sourceAbs, { density: 300 })
    .resize(TARGET.keySize, TARGET.keySize, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toFile(destAbs);
  return {
    animated: (meta.pages || 1) > 1,
    format: meta.format,
    width: meta.width,
    height: meta.height,
  };
}

function claimOutput(preferred, sourceAbs, used) {
  const owner = used.get(preferred);
  if (!owner || owner === sourceAbs) {
    used.set(preferred, sourceAbs);
    return preferred;
  }
  const ext = path.posix.extname(preferred);
  const base = preferred.slice(0, -ext.length);
  let index = 2;
  let candidate = `${base}-${index}${ext}`;
  while (used.has(candidate) && used.get(candidate) !== sourceAbs) {
    index += 1;
    candidate = `${base}-${index}${ext}`;
  }
  used.set(candidate, sourceAbs);
  return candidate;
}

export async function resizeManifestIcons(pluginRoot, imageRefs) {
  const warnings = [];
  const changes = [];
  const notes = [];
  const cache = new Map();
  const used = new Map();

  for (const ref of imageRefs) {
    const resolved = await resolveIcon(pluginRoot, ref.spec);
    if (!resolved) {
      warnings.push({
        code: "icon-missing",
        message: `Icon "${ref.spec}" does not match a file in the plugin. The manifest path was left unchanged.`,
      });
      continue;
    }

    let outputRel = cache.get(resolved.absolute);
    if (!outputRel) {
      outputRel = claimOutput(outputRelative(resolved.relative), resolved.absolute, used);
      const destAbs = path.resolve(pluginRoot, ...outputRel.split("/"));
      if (!isInside(pluginRoot, destAbs)) {
        warnings.push({
          code: "icon-resize-failed",
          message: `Refused to write resized icon ${outputRel} because it escapes the plugin.`,
        });
        continue;
      }
      try {
        const info = await rasterizeIcon(resolved.absolute, destAbs);
        cache.set(resolved.absolute, outputRel);
        changes.push({
          code: "icon-resized",
          message: `${ref.spec} → ${outputRel} (${TARGET.keySize}×${TARGET.keySize} PNG, from ${info.width || "?"}×${info.height || "?"} ${info.format || "image"}).`,
        });
        if (info.animated) {
          warnings.push({
            code: "gif-animation-flattened",
            message: `${resolved.relative} is animated. The M18 icon was written as a still ${TARGET.keySize}×${TARGET.keySize} PNG of the first frame.`,
          });
        }
      } catch (error) {
        warnings.push({
          code: "icon-resize-failed",
          message: `Could not resize ${resolved.relative} (${error.message}). The original manifest path was kept.`,
        });
        continue;
      }
    }

    ref.container[ref.key] = outputRel;
  }

  if (changes.length) {
    notes.push({
      code: "icon-size",
      message: `Icons are resized to ${TARGET.keySize}×${TARGET.keySize} PNG and stored under m18-icons/. That matches the M18 key and the Stream Dock icon library. Original files stay in the package because plugin code may load them by path. The plugin host accepts PNG; the device SDK converts a key image to ${TARGET.keySize}×${TARGET.keySize} JPEG on the way to the panel.`,
    });
  }

  return { warnings, changes, notes };
}
