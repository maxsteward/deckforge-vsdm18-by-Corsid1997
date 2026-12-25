import assert from "node:assert/strict";
import test from "node:test";
import { isElgatoSoftwareVersion, translateManifest, translateOperatingSystems } from "../src/manifest.js";

test("lowercases action UUIDs and renames Encoder to Knob", () => {
  const { manifest, changes, warnings } = translateManifest({
    UUID: "com.Example.Plugin",
    Name: "Demo",
    Author: "Ada",
    Version: "1.0.0",
    Description: "Demo",
    Icon: "imgs/plugin",
    SDKVersion: 2,
    Software: { MinimumVersion: "6.5" },
    Actions: [
      {
        UUID: "com.Example.Plugin.Action",
        Name: "Go",
        Icon: "imgs/action",
        Controllers: ["Keypad", "Encoder", "Neo"],
        Encoder: { layout: "$A0", TriggerDescription: { Rotate: "Turn" } },
        States: [{ Image: "imgs/action", FontSize: 16 }],
      },
    ],
  });

  assert.equal(manifest.UUID, "com.example.plugin");
  assert.equal(manifest.Actions[0].UUID, "com.example.plugin.action");
  assert.deepEqual(manifest.Actions[0].Controllers, ["Keypad", "Knob"]);
  assert.equal(manifest.Actions[0].Encoder, undefined);
  assert.equal(manifest.Actions[0].States[0].FontSize, 16);
  assert.equal(manifest.SDKVersion, 1);
  assert.equal(manifest.Software.MinimumVersion, "2.10.179.426");
  assert.equal(manifest.$schema, undefined);
  assert.ok(changes.some((change) => change.code === "controller-knob"));
  assert.ok(warnings.some((warning) => warning.code === "encoder-layout-removed"));
  assert.ok(warnings.some((warning) => warning.code === "controller-neo"));
});

test("keeps a Stream Dock software version and drops profiles", () => {
  const { manifest, notes, warnings } = translateManifest({
    Name: "Keep",
    Author: "Ada",
    Version: "2.0.0",
    Description: "Keep",
    Software: { MinimumVersion: "2.9" },
    SDKVersion: 1,
    Profiles: [{ Name: "profiles/default", DeviceType: 7 }],
    Actions: [{ UUID: "com.example.keep", Name: "Keep", States: [{ Image: "a" }], Controllers: ["Knob"] }],
  });

  assert.equal(manifest.Software.MinimumVersion, "2.9");
  assert.equal(manifest.Profiles, undefined);
  assert.equal(manifest.Actions[0].Controllers[0], "Knob");
  assert.ok(notes.some((note) => note.code === "software-version-kept"));
  assert.ok(warnings.some((warning) => warning.code === "profiles-removed"));
  assert.ok(warnings.some((warning) => warning.code === "m18-no-knobs"));
});

test("recognizes Elgato application versions", () => {
  assert.equal(isElgatoSoftwareVersion("6.5"), true);
  assert.equal(isElgatoSoftwareVersion("7.1"), true);
  assert.equal(isElgatoSoftwareVersion("2.9"), false);
  assert.equal(isElgatoSoftwareVersion("2.10.179.426"), false);
  assert.equal(isElgatoSoftwareVersion("3.10.188.226"), false);
});

test("does not invent a macOS row for a Windows-only binary manifest", () => {
  const manifest = { OS: [{ Platform: "windows", MinimumVersion: "10" }] };
  const { warnings } = translateOperatingSystems(manifest, { canRunOnMac: false });
  assert.deepEqual(manifest.OS, [{ Platform: "windows", MinimumVersion: "10" }]);
  assert.ok(warnings.some((warning) => warning.code === "windows-only"));
});
