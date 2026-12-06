import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { strToU8, unzipSync, zipSync } from "fflate";
import sharp from "sharp";
import { convertPlugin } from "../src/convert.js";
import { extractPluginArchive } from "../src/archive.js";

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/com.example.counter.sdPlugin",
);

async function pixel(file, x, y) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return { info, rgba: [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]] };
}

function codes(report, key) {
  return new Set(report[key].map((item) => item.code));
}

test("converts the sample Stream Deck plugin", { timeout: 30000 }, async () => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-out-"));
  try {
    const report = await convertPlugin(fixture, { outDir: out });
    assert.equal(report.ok, true);
    assert.equal(report.plugin.uuid, "com.example.counter");

    const manifest = JSON.parse(await fs.readFile(path.join(report.outputFolder, "manifest.json"), "utf8"));
    assert.equal(manifest.UUID, "com.example.counter");
    assert.equal(manifest.SDKVersion, 1);
    assert.equal(manifest.Software.MinimumVersion, "2.10.179.426");
    assert.equal(manifest.Nodejs.Version, "20");
    assert.equal(manifest.Nodejs.Debug, "--inspect=127.0.0.1:9233");
    assert.equal(manifest.$schema, undefined);
    assert.equal(manifest.Profiles, undefined);
    assert.equal(manifest.CodePath, "deckmate-launch.cjs");
    assert.equal(manifest.CodePathMac, "deckmate-launch.cjs");
    assert.equal(manifest.CodePathWin, "bin/plugin.exe");
    assert.deepEqual(manifest.Actions[0].Controllers, ["Keypad", "Knob", "Information"]);
    assert.equal(manifest.Actions[0].Encoder, undefined);
    assert.equal(manifest.Actions[0].UUID, "com.example.counter.increment");
    assert.equal(manifest.Actions[0].States[0].FontSize, 12);
    assert.equal(manifest.Actions[1].Controllers[0], "Knob");
    assert.match(manifest.Icon, /^m18-icons\/imgs\/plugin\.png$/);
    assert.match(manifest.Actions[0].Icon, /^m18-icons\/imgs\/action\.png$/);
    assert.equal(manifest.Actions[0].States[0].Image, manifest.Actions[0].Icon);
    assert.deepEqual(manifest.ApplicationsToMonitor.mac, ["com.example.demo"]);

    const actionIcon = await pixel(path.join(report.outputFolder, manifest.Actions[0].Icon), 32, 32);
    assert.equal(actionIcon.info.width, 64);
    assert.equal(actionIcon.info.height, 64);
    assert.ok(actionIcon.rgba[2] > 200, "expected the @2x blue source, not the red 1x icon");
    assert.ok(actionIcon.rgba[0] < 30);

    const pluginIcon = await pixel(path.join(report.outputFolder, manifest.Icon), 32, 32);
    assert.ok(pluginIcon.rgba[0] > 200 && pluginIcon.rgba[1] > 200, "expected the yellow @2x plugin icon");

    await fs.access(path.join(report.outputFolder, "imgs/action.png"));
    await fs.access(path.join(report.outputFolder, "deckmate-streamdock-shim.cjs"));
    await fs.access(path.join(report.outputFolder, "package.json"));

    const javascript = await fs.readFile(path.join(report.outputFolder, "bin/plugin.js"), "utf8");
    assert.match(javascript, /com\.example\.counter\.increment/);
    assert.doesNotMatch(javascript, /com\.Example\.Counter/);

    const locale = JSON.parse(await fs.readFile(path.join(report.outputFolder, "en.json"), "utf8"));
    assert.ok(locale["com.example.counter.increment"]);
    assert.equal(locale["com.Example.Counter.Increment"], undefined);

    const inspector = await fs.readFile(path.join(report.outputFolder, "ui/pi.html"), "utf8");
    assert.match(inspector, /data-deckmate-shim="1"/);
    assert.match(inspector, /connectElgatoStreamDeckSocket/);
    assert.match(inspector, /com\.example\.counter\.increment/);
    assert.ok(inspector.indexOf("data-deckmate-shim") < inspector.indexOf("sdpi-components.js"));

    await assert.rejects(fs.access(path.join(report.outputFolder, "profiles/default.streamDeckProfile")));

    const warningCodes = codes(report, "warnings");
    for (const code of [
      "profiles-removed",
      "profile-file-removed",
      "encoder-layout-removed",
      "m18-no-knobs",
      "controller-information",
      "setFeedback",
      "setFeedbackLayout",
      "touchTap",
      "dial-events",
      "sdpi",
      "native-windows-binary",
    ]) {
      assert.ok(warningCodes.has(code), `missing warning ${code}`);
    }
    assert.ok(codes(report, "changes").has("shim-installed"));
    assert.ok(codes(report, "changes").has("node-version"));
    assert.ok(codes(report, "notes").has("icon-size"));

    const installer = await fs.readFile(report.outputInstaller);
    assert.equal(installer[0], 0x50);
    assert.equal(installer[1], 0x4b);
    const packed = unzipSync(new Uint8Array(installer));
    const manifestPath = Object.keys(packed).find((name) => name.endsWith("com.example.counter.sdPlugin/manifest.json"));
    assert.ok(manifestPath, "installer zip is missing the plugin folder");
    assert.equal(JSON.parse(new TextDecoder().decode(packed[manifestPath])).UUID, "com.example.counter");

    const run = spawnSync(
      process.execPath,
      [path.join(report.outputFolder, "deckmate-launch.cjs"), "-port", "9999", "-pluginUUID", "abc"],
      { cwd: report.outputFolder, encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    const captured = JSON.parse(await fs.readFile(path.join(report.outputFolder, "argv-capture.json"), "utf8"));
    assert.equal(captured.argv1, path.join(report.outputFolder, "bin/plugin.js"));
    assert.deepEqual(captured.argv.slice(0, 2), ["-port", "9999"]);
  } finally {
    await fs.rm(out, { recursive: true, force: true });
  }
});

test("converts a .streamDeckPlugin archive", { timeout: 30000 }, async () => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-zip-"));
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-archive-"));
  try {
    const entries = {};
    async function addDir(dir, prefix) {
      const children = await fs.readdir(dir, { withFileTypes: true });
      for (const child of children) {
        const abs = path.join(dir, child.name);
        const rel = `${prefix}${child.name}`;
        if (child.isDirectory()) await addDir(abs, `${rel}/`);
        else entries[`com.example.counter.sdPlugin/${rel}`] = new Uint8Array(await fs.readFile(abs));
      }
    }
    await addDir(fixture, "");
    const archive = path.join(archiveDir, "Counter.streamDeckPlugin");
    await fs.writeFile(archive, Buffer.from(zipSync(entries)));

    const report = await convertPlugin(archive, { outDir: out });
    assert.equal(report.plugin.uuid, "com.example.counter");
    const manifest = JSON.parse(await fs.readFile(path.join(report.outputFolder, "manifest.json"), "utf8"));
    assert.equal(manifest.Actions[0].Controllers[1], "Knob");
    assert.equal(manifest.Actions[0].UUID, "com.example.counter.increment");
  } finally {
    await fs.rm(out, { recursive: true, force: true });
    await fs.rm(archiveDir, { recursive: true, force: true });
  }
});

test("refuses an archive entry that escapes the plugin", async () => {
  const dest = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-slip-"));
  try {
    const zipped = zipSync({
      "com.example.plugin.sdPlugin/manifest.json": strToU8('{"Name":"X"}'),
      "com.example.plugin.sdPlugin/../../escaped.txt": strToU8("nope"),
    });
    await assert.rejects(extractPluginArchive(Buffer.from(zipped), dest), /escapes the plugin directory/);
  } finally {
    await fs.rm(dest, { recursive: true, force: true });
  }
});

test("warns instead of failing when the plugin is a Windows binary only", { timeout: 30000 }, async () => {
  const source = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-native-"));
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-native-out-"));
  try {
    await fs.writeFile(path.join(source, "plugin.exe"), Buffer.from("MZ\0\0native"));
    await fs.writeFile(
      path.join(source, "manifest.json"),
      JSON.stringify({
        Name: "Native",
        Author: "Example",
        Version: "1.0.0",
        Description: "Windows only",
        Icon: "missing-icon",
        CodePathWin: "plugin.exe",
        SDKVersion: 2,
        Software: { MinimumVersion: "6.6" },
        OS: [{ Platform: "windows", MinimumVersion: "10" }],
        Actions: [
          {
            UUID: "com.Example.Native.Go",
            Name: "Go",
            Icon: "missing-icon",
            Controllers: ["Keypad"],
            States: [{ Image: "missing-icon" }],
          },
        ],
      }),
    );
    const report = await convertPlugin(source, { outDir: out });
    assert.equal(report.ok, true);
    assert.ok(codes(report, "warnings").has("native-windows-binary"));
    assert.ok(codes(report, "warnings").has("icon-missing"));
    assert.ok(codes(report, "warnings").has("windows-only"));
    const manifest = JSON.parse(await fs.readFile(path.join(report.outputFolder, "manifest.json"), "utf8"));
    assert.equal(manifest.CodePathWin, "plugin.exe");
    assert.equal(manifest.CodePath, undefined);
    assert.equal(manifest.Actions[0].UUID, "com.example.native.go");
  } finally {
    await fs.rm(source, { recursive: true, force: true });
    await fs.rm(out, { recursive: true, force: true });
  }
});

test("fails clearly when the input has no manifest", async () => {
  const source = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-empty-"));
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "deckmate-empty-out-"));
  try {
    await assert.rejects(convertPlugin(source, { outDir: out }), /No manifest\.json/);
    await assert.rejects(convertPlugin(path.join(source, "missing.streamDeckPlugin"), { outDir: out }), /not found/);
  } finally {
    await fs.rm(source, { recursive: true, force: true });
    await fs.rm(out, { recursive: true, force: true });
  }
});
