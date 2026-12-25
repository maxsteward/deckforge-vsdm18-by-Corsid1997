import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractPluginArchive, zipPlugin } from "./archive.js";
import { TARGET, TEXT_EXTENSIONS } from "./constants.js";
import { classifyEntry, fieldEntry, isHtml, isInside, isJavaScript, toPosix } from "./entries.js";
import { copyTree, walkFiles } from "./fsutil.js";
import { resizeManifestIcons } from "./icons.js";
import { translateManifest, translateNodeRuntime, translateOperatingSystems } from "./manifest.js";
import { dedupeItems } from "./report.js";
import { injectShim, replaceUuids, scanSource, scriptSrc } from "./text.js";

const runtimeDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "runtime");
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const CODE_FIELDS = ["CodePath", "CodePathMac", "CodePathWin"];

function pluginFolderName(uuid) {
  const cleaned = String(uuid || "plugin")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return `${cleaned || "plugin"}.sdPlugin`;
}

function hostRelative(manifest, platform) {
  if (platform === "mac") return fieldEntry(manifest, "CodePathMac") || fieldEntry(manifest, "CodePath");
  if (platform === "win") return fieldEntry(manifest, "CodePathWin") || fieldEntry(manifest, "CodePath");
  return fieldEntry(manifest, "CodePath") || fieldEntry(manifest, "CodePathMac") || fieldEntry(manifest, "CodePathWin");
}

function canRunOnMac(info) {
  if (!info) return false;
  if (info.kind === "js" || info.kind === "html" || info.kind === "script") return true;
  if (info.kind === "native" && info.binary?.kind !== "pe") return true;
  return false;
}

function entryWarnings(field, info, { macUsesLauncher }) {
  if (!info) return [];
  const rel = info.relPath;
  if (info.kind === "missing") {
    return [{ code: "entry-missing", message: `${field} points at ${rel}, which is not in the plugin.` }];
  }
  if (info.kind === "escape") {
    return [{ code: "entry-escape", message: `${field} points outside the plugin (${rel}) and was left unchanged.` }];
  }
  if (info.kind === "python") {
    return [
      {
        code: "python-entry",
        message: `${field} is ${rel}. Stream Dock does not launch .py files (the Python SDK ships a packaged executable). No Python WebSocket shim was injected, so setFeedback in this file has to be changed by hand.`,
      },
    ];
  }
  if (info.kind === "script") {
    return [
      {
        code: "script-entry",
        message: `${field} is a script (${rel}). It was copied unchanged. The WebSocket shim loads only when Stream Dock starts deckmate-launch.cjs.`,
      },
    ];
  }
  if (info.kind === "other") {
    return [
      {
        code: "entry-unknown",
        message: `${field} (${rel}) is not JavaScript, HTML, or a recognized binary. It was copied unchanged and was not shimmed.`,
      },
    ];
  }
  if (info.kind !== "native") return [];

  const binary = info.binary;
  if (binary.kind === "pe") {
    const macNote = macUsesLauncher ? " macOS will launch deckmate-launch.cjs instead." : " It will not run on macOS.";
    return [
      {
        code: "native-windows-binary",
        message: `${field} is ${rel}, a Windows executable. It was copied unchanged, so the WebSocket shim cannot patch setFeedback inside it.${macNote}`,
      },
    ];
  }
  if (binary.kind === "macho" || binary.kind === "macho-fat") {
    if (!binary.runnableOnAppleSilicon) {
      return [
        {
          code: "native-mac-rosetta",
          message: `${field} is ${rel}, a Mach-O binary (${binary.arch}) without arm64. An Apple Silicon Mac can run it only through Rosetta. Native code was not shimmed, so setFeedback in that binary is unchanged.`,
        },
      ];
    }
    return [
      {
        code: "native-mac-binary",
        message: `${field} is ${rel}, a native ${binary.arch} binary. It was copied unchanged. The shim cannot patch native code, so setFeedback and setFeedbackLayout in that binary stay as they are.`,
      },
    ];
  }
  if (binary.kind === "elf") {
    return [
      {
        code: "native-linux-binary",
        message: `${field} is ${rel}, a Linux ELF binary (${binary.arch}). The Stream Dock desktop host is macOS and Windows, so this entry will not run there. It was copied unchanged.`,
      },
    ];
  }
  return [];
}

function launchChoice(info) {
  if (!info) return null;
  return { entry: info.relPath, esm: Boolean(info.esm) };
}

async function readManifest(sourceDir) {
  const manifestPath = path.join(sourceDir, "manifest.json");
  let raw;
  try {
    raw = await fs.readFile(manifestPath, "utf8");
  } catch {
    throw new Error(`No manifest.json in ${sourceDir}. Expected an Elgato .sdPlugin folder or a .streamDeckPlugin archive.`);
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(`manifest.json is not valid JSON: ${error.message}`);
  }
}

async function convertDirectory(sourceDir, options, extraWarnings) {
  const outDir = path.resolve(options.outDir || "dist");
  if (path.resolve(sourceDir) === outDir || isInside(sourceDir, outDir)) {
    throw new Error("The output directory must not be inside the input plugin.");
  }

  const folderHint = path.basename(sourceDir);
  const sourceManifest = await readManifest(sourceDir);
  const translated = translateManifest(sourceManifest, { folderName: folderHint });
  const manifest = translated.manifest;
  const warnings = [...extraWarnings, ...translated.warnings];
  const changes = [...translated.changes];
  const notes = [...translated.notes];

  const originalPaths = CODE_FIELDS.map((field) => fieldEntry(manifest, field)).filter(Boolean);
  changes.push(...translateNodeRuntime(manifest, originalPaths));

  const folder = pluginFolderName(manifest.UUID || folderHint);
  const outputFolder = path.join(outDir, folder);
  await fs.rm(outputFolder, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });

  const copyContext = { root: sourceDir, seen: new Set(), warnings: [] };
  await copyTree(sourceDir, outputFolder, copyContext);
  warnings.push(...copyContext.warnings);

  const icons = await resizeManifestIcons(outputFolder, translated.imageRefs);
  warnings.push(...icons.warnings);
  changes.push(...icons.changes);
  notes.push(...icons.notes);

  const classified = {};
  for (const field of CODE_FIELDS) {
    const rel = fieldEntry(manifest, field);
    if (rel) classified[field] = classifyEntry(outputFolder, rel);
  }

  const jsRoles = {};
  for (const field of CODE_FIELDS) {
    if (classified[field]?.kind === "js") jsRoles[field] = classified[field];
  }
  const wantShim = options.shim !== false;
  const launcherInstalled = wantShim && Object.keys(jsRoles).length > 0;

  const macChoice = launchChoice(jsRoles.CodePathMac || jsRoles.CodePath || jsRoles.CodePathWin);
  const winChoice = launchChoice(jsRoles.CodePathWin || jsRoles.CodePath || jsRoles.CodePathMac);
  const defaultChoice = launchChoice(jsRoles.CodePath || jsRoles.CodePathMac || jsRoles.CodePathWin);

  const macHostRel = hostRelative(manifest, "mac");
  const macHost = macHostRel ? classified.CodePathMac || classified.CodePath : null;
  const osResult = translateOperatingSystems(manifest, { canRunOnMac: canRunOnMac(macHost) });
  warnings.push(...osResult.warnings);
  changes.push(...osResult.changes);

  for (const field of CODE_FIELDS) {
    warnings.push(...entryWarnings(field, classified[field], { macUsesLauncher: launcherInstalled }));
  }

  let sawNodeModules = false;
  let htmlInjected = 0;
  const htmlTargets = [];

  await walkFiles(outputFolder, async (abs, info) => {
    if (info.nodeModules) {
      sawNodeModules = true;
      return;
    }
    const rel = toPosix(path.relative(outputFolder, abs));
    if (rel.endsWith(".streamDeckProfile")) {
      await fs.rm(abs);
      warnings.push({
        code: "profile-file-removed",
        message: `Removed ${rel}. Stream Deck profile packages cannot be installed on Stream Dock.`,
      });
      return;
    }
    if (path.basename(abs) === "manifest.json" && path.dirname(abs) === outputFolder) return;

    const ext = path.extname(abs).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) return;
    const stat = await fs.stat(abs);
    if (stat.size > MAX_TEXT_BYTES) {
      warnings.push({
        code: "text-skipped",
        message: `Skipped scanning ${rel} (${stat.size} bytes). Files over 2 MB are copied unchanged.`,
      });
      return;
    }

    const base = path.basename(abs);
    if (base.startsWith("deckmate-streamdock-shim") || base === "deckmate-launch.cjs" || base === "deckmate-launch.json") {
      return;
    }

    let text = await fs.readFile(abs, "utf8");
    const replaced = replaceUuids(text, translated.uuidMap);
    text = replaced.text;
    const shimForFile = (isJavaScript(rel) && launcherInstalled) || (isHtml(rel) && wantShim);
    warnings.push(...scanSource(text, rel, shimForFile));
    if (isHtml(rel) && wantShim) htmlTargets.push(abs);
    if (replaced.replacements > 0 || (isHtml(rel) && wantShim)) {
      await fs.writeFile(abs, text);
    }
  });

  if (wantShim && (launcherInstalled || htmlTargets.length > 0)) {
    const shimSource = path.join(runtimeDir, "deckmate-streamdock-shim.cjs");
    await fs.copyFile(shimSource, path.join(outputFolder, "deckmate-streamdock-shim.js"));
    await fs.copyFile(shimSource, path.join(outputFolder, "deckmate-streamdock-shim.cjs"));
  }

  for (const htmlFile of htmlTargets) {
    const current = await fs.readFile(htmlFile, "utf8");
    const src = scriptSrc(htmlFile, path.join(outputFolder, "deckmate-streamdock-shim.js"));
    const injected = injectShim(current, src);
    if (injected.injected) {
      await fs.writeFile(htmlFile, injected.html);
      htmlInjected += 1;
    }
  }

  if (launcherInstalled && defaultChoice) {
    const launchConfig = {};
    if (macChoice) launchConfig.mac = macChoice;
    if (winChoice) launchConfig.win = winChoice;
    if (defaultChoice) launchConfig.default = defaultChoice;
    await fs.copyFile(path.join(runtimeDir, "deckmate-launch.cjs"), path.join(outputFolder, "deckmate-launch.cjs"));
    await fs.writeFile(path.join(outputFolder, "deckmate-launch.json"), `${JSON.stringify(launchConfig, null, 2)}\n`);

    const anyEsm = Object.values(jsRoles).some((entry) => entry.esm);
    const packagePath = path.join(outputFolder, "package.json");
    if (!anyEsm) {
      let hasPackage = true;
      try {
        await fs.access(packagePath);
      } catch {
        hasPackage = false;
      }
      if (!hasPackage) {
        await fs.writeFile(packagePath, `${JSON.stringify({ private: true, type: "commonjs" }, null, 2)}\n`);
        notes.push({
          code: "package-type",
          message:
            'Added package.json with "type": "commonjs" so Node loads the plugin as CommonJS. Without it, a parent folder that is an ES module (including this repo) would reject require().',
        });
      }
    }

    if (!classified.CodePath || classified.CodePath.kind === "js") manifest.CodePath = "deckmate-launch.cjs";
    if (!classified.CodePathMac || classified.CodePathMac.kind === "js") manifest.CodePathMac = "deckmate-launch.cjs";
    if (!classified.CodePathWin || classified.CodePathWin.kind === "js") manifest.CodePathWin = "deckmate-launch.cjs";

    changes.push({
      code: "shim-installed",
      message:
        "Installed deckmate-launch.cjs, which loads a WebSocket shim before the original JavaScript. setFeedback becomes setTitle and, when an image is present, setImage. setFeedbackLayout and setTriggerDescription are ignored.",
    });
  }

  if (htmlInjected > 0) {
    changes.push({
      code: "shim-html",
      message: `Injected the WebSocket shim into ${htmlInjected} HTML file${htmlInjected === 1 ? "" : "s"}. connectElgatoStreamDeckSocket is unchanged because Stream Dock calls that same function.`,
    });
  }

  if (sawNodeModules) {
    const message = launcherInstalled
      ? "Dependencies in node_modules were copied unchanged and were not scanned. The launcher still patches WebSocket.send, including require('ws')."
      : "Dependencies in node_modules were copied unchanged and were not scanned. No JavaScript launcher was installed, so calls inside dependencies were not rewritten.";
    (launcherInstalled ? notes : warnings).push({ code: "node-modules", message });
  }

  await fs.writeFile(path.join(outputFolder, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  let outputPackage = null;
  let outputInstaller = null;
  if (options.package !== false) {
    const bytes = await zipPlugin(outputFolder, folder);
    outputPackage = path.join(outDir, `${folder}.zip`);
    const installerDir = path.join(outDir, "install");
    outputInstaller = path.join(installerDir, folder);
    await fs.writeFile(outputPackage, bytes);
    await fs.mkdir(installerDir, { recursive: true });
    await fs.writeFile(outputInstaller, bytes);
    notes.push({
      code: "install",
      message: `Copy the folder into ~/Library/Application Support/HotSpot/StreamDock/plugins/ on macOS, or %APPDATA%\\HotSpot\\StreamDock\\plugins\\ on Windows, and restart Stream Dock. install/${folder} is that same zip with the .zip suffix removed, which is the double-click installer described in the MiraBox packaging tutorial. It lives under install/ so it does not overwrite the folder.`,
    });
  }

  const report = {
    ok: true,
    input: path.resolve(options.inputLabel || sourceDir),
    outputFolder,
    outputPackage,
    outputInstaller,
    plugin: {
      name: manifest.Name,
      uuid: manifest.UUID,
      version: manifest.Version,
      author: manifest.Author,
    },
    target: {
      device: TARGET.device,
      keySize: TARGET.keySize,
      screenSize: [TARGET.screenWidth, TARGET.screenHeight],
      keyCount: TARGET.keyCount,
      knobs: TARGET.hasKnobs,
    },
    changes: dedupeItems(changes),
    notes: dedupeItems(notes),
    warnings: dedupeItems(warnings),
  };

  await fs.writeFile(path.join(outDir, `${folder}.conversion-report.json`), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

export async function convertPlugin(input, options = {}) {
  const resolved = path.resolve(input);
  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch {
    throw new Error(`Input not found: ${input}`);
  }

  if (stat.isDirectory()) {
    return convertDirectory(resolved, { ...options, inputLabel: resolved }, []);
  }

  if (!stat.isFile()) {
    throw new Error("Input must be a .sdPlugin directory or a .streamDeckPlugin archive.");
  }

  const buffer = await fs.readFile(resolved);
  const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (!isZip) {
    throw new Error(`${input} is not a directory or a zip-based .streamDeckPlugin archive.`);
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-src-"));
  try {
    const extracted = await extractPluginArchive(buffer, tempDir);
    return await convertDirectory(tempDir, { ...options, inputLabel: resolved }, extracted.warnings);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
