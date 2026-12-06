import { TARGET } from "./constants.js";

function item(code, message, extra = {}) {
  return { code, message, ...extra };
}

function rememberUuid(uuidMap, value) {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  const lower = trimmed.toLowerCase();
  uuidMap.set(trimmed, lower);
  return lower;
}

/**
 * Elgato Stream Deck software versions in the wild are 4.x–7.x (the public
 * schema lists 6.4 through 7.6). Stream Dock versions are 2.x or 3.x, often
 * with a four-part build such as 2.10.179.426 or the short sample value 2.9.
 */
export function isElgatoSoftwareVersion(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  const major = Number(value.split(".")[0]);
  return Number.isInteger(major) && major >= 4 && major <= 9;
}

function dedupe(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function pushImage(imageRefs, warnings, container, key, kind, label) {
  const value = container[key];
  if (value == null || value === "") return;
  if (typeof value !== "string") {
    warnings.push(item("icon-unsupported", `${label} ${key} is not a string path and was left unchanged.`));
    return;
  }
  imageRefs.push({ container, key, spec: value, kind });
}

function describeEncoder(encoder) {
  const parts = [];
  if (encoder.layout) parts.push(`layout ${encoder.layout}`);
  if (encoder.background) parts.push(`background ${encoder.background}`);
  if (encoder.Icon) parts.push(`icon ${encoder.Icon}`);
  if (encoder.StackColor) parts.push("stack color");
  if (encoder.TriggerDescription && typeof encoder.TriggerDescription === "object") {
    parts.push(`triggers ${Object.keys(encoder.TriggerDescription).join(", ")}`);
  }
  return parts;
}

/**
 * Translate an Elgato manifest object into a Stream Dock manifest object.
 * Image files are not resized here; imageRefs point at the cloned manifest
 * so the caller can fill in the resized paths.
 */
export function translateManifest(source, { folderName } = {}) {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("manifest.json must be a JSON object.");
  }

  const manifest = structuredClone(source);
  const warnings = [];
  const changes = [];
  const notes = [];
  const uuidMap = new Map();
  const imageRefs = [];

  notes.push(
    item(
      "target-device",
      `${TARGET.device} has ${TARGET.keyCount} LCD keys at ${TARGET.keySize}×${TARGET.keySize}, a ${TARGET.screenWidth}×${TARGET.screenHeight} screen, and no rotary knobs. The open-source StreamDockM18 driver uploads images for logical keys 1–15 and uses separate hardware codes for keys 16–18. The Stream Dock app places actions; this converter does not remap key indexes.`,
    ),
  );

  if (Object.prototype.hasOwnProperty.call(manifest, "$schema")) {
    notes.push(item("schema-removed", "Removed the Elgato $schema URL. Stream Dock does not use it."));
    delete manifest.$schema;
  }

  if (typeof manifest.UUID === "string") {
    const next = rememberUuid(uuidMap, manifest.UUID);
    if (manifest.UUID !== next) {
      changes.push(item("uuid-lowercase", `Plugin UUID ${manifest.UUID} → ${next}.`));
    }
    manifest.UUID = next;
  } else if (folderName) {
    const inferred = rememberUuid(uuidMap, folderName.replace(/\.sdPlugin$/i, ""));
    manifest.UUID = inferred;
    notes.push(item("uuid-inferred", `The manifest had no plugin UUID. Using the folder name ${inferred}.`));
  }

  if (manifest.SDKVersion !== TARGET.sdkVersion) {
    changes.push(
      item(
        "sdk-version",
        `SDKVersion ${manifest.SDKVersion ?? "(missing)"} → ${TARGET.sdkVersion}, matching the VSD Inside and MiraBox plugin samples.`,
      ),
    );
    manifest.SDKVersion = TARGET.sdkVersion;
  }

  if (!manifest.Software || typeof manifest.Software !== "object" || Array.isArray(manifest.Software)) {
    manifest.Software = {};
  }
  const softwareVersion = manifest.Software.MinimumVersion;
  if (softwareVersion == null || softwareVersion === "" || isElgatoSoftwareVersion(String(softwareVersion))) {
    changes.push(
      item(
        "software-version",
        `Software.MinimumVersion ${softwareVersion ?? "(missing)"} → ${TARGET.softwareMinimumVersion}. Elgato application versions are not Stream Dock versions.`,
      ),
    );
    manifest.Software.MinimumVersion = TARGET.softwareMinimumVersion;
  } else {
    notes.push(item("software-version-kept", `Kept Software.MinimumVersion ${softwareVersion}.`));
  }

  if (manifest.Profiles != null) {
    warnings.push(
      item(
        "profiles-removed",
        "Elgato Profiles were removed. Stream Deck device-type ids do not map onto Stream Dock profiles, so they cannot be converted automatically.",
      ),
    );
    delete manifest.Profiles;
  }

  if (manifest.ApplicationsToMonitor) {
    notes.push(
      item(
        "applications-to-monitor",
        "ApplicationsToMonitor was passed through. Stream Dock's protocol includes applicationDidLaunch and applicationDidTerminate, but bundle ids were not rewritten and this was not verified on an M18.",
      ),
    );
  }

  if (!Array.isArray(manifest.Actions)) {
    warnings.push(item("actions-missing", "Actions is missing or not an array. Replaced it with an empty list."));
    manifest.Actions = [];
  } else if (manifest.Actions.length === 0) {
    warnings.push(item("actions-missing", "The manifest has no actions, so Stream Dock will have nothing to drag onto a key."));
  }

  let sawKnob = false;
  manifest.Actions.forEach((action, index) => {
    const label = `Actions[${index}]`;
    if (!action || typeof action !== "object" || Array.isArray(action)) {
      warnings.push(item("action-invalid", `${label} is not an object and was left unchanged.`));
      return;
    }

    if (typeof action.UUID === "string") {
      const next = rememberUuid(uuidMap, action.UUID);
      if (action.UUID !== next) {
        changes.push(item("uuid-lowercase", `Action UUID ${action.UUID} → ${next}.`, { action: next }));
      }
      action.UUID = next;
    } else {
      warnings.push(item("action-uuid-missing", `${label} has no UUID. Stream Dock matches actions by that string.`));
    }

    const actionId = action.UUID || label;

    if (action.Controllers == null) {
      action.Controllers = ["Keypad"];
      notes.push(
        item(
          "controllers-defaulted",
          `Action ${actionId}: Controllers was omitted. Defaulted to ["Keypad"], which is what Stream Deck does.`,
          { action: action.UUID },
        ),
      );
    } else if (!Array.isArray(action.Controllers)) {
      warnings.push(item("controllers-invalid", `Action ${actionId}: Controllers is not an array and was left unchanged.`, { action: action.UUID }));
    } else {
      const next = [];
      let renamedEncoder = false;
      for (const controller of action.Controllers) {
        if (controller === "Encoder") {
          next.push("Knob");
          renamedEncoder = true;
          sawKnob = true;
        } else if (controller === "Knob") {
          next.push("Knob");
          sawKnob = true;
        } else if (controller === "Neo") {
          warnings.push(
            item(
              "controller-neo",
              `Action ${actionId}: the Stream Deck Neo controller is not part of Stream Dock and was removed.`,
              { action: action.UUID },
            ),
          );
        } else if (controller === "Information") {
          next.push("Information");
          warnings.push(
            item(
              "controller-information",
              `Action ${actionId}: the Information controller was kept. The M18 has no separate information panel, so this action is only useful on Stream Dock models that have one.`,
              { action: action.UUID },
            ),
          );
        } else if (controller === "Keypad") {
          next.push("Keypad");
        } else {
          warnings.push(
            item(
              "controller-unknown",
              `Action ${actionId}: unknown controller "${controller}" was kept unchanged.`,
              { action: action.UUID },
            ),
          );
          next.push(controller);
        }
      }
      action.Controllers = dedupe(next);
      if (renamedEncoder) {
        changes.push(item("controller-knob", `Action ${actionId}: controller Encoder → Knob.`, { action: action.UUID }));
      }
    }

    if (action.Encoder && typeof action.Encoder === "object") {
      const parts = describeEncoder(action.Encoder);
      warnings.push(
        item(
          "encoder-layout-removed",
          `Action ${actionId}: removed the Encoder block${parts.length ? ` (${parts.join("; ")})` : ""}. Stream Dock knobs have no layout, background, or trigger-description fields.`,
          { action: action.UUID },
        ),
      );
      delete action.Encoder;
    }

    if (Array.isArray(action.Controllers) && action.Controllers.length === 1 && action.Controllers[0] === "Knob") {
      warnings.push(
        item(
          "m18-no-knobs",
          `Action ${actionId} only supports Knob. The M18 has LCD keys and no rotary dial, so this action cannot be placed on an M18 key. It stays in the package for Stream Dock models that have knobs.`,
          { action: action.UUID },
        ),
      );
    }

    if (!Array.isArray(action.States)) {
      warnings.push(item("states-missing", `Action ${actionId} has no States array.`, { action: action.UUID }));
    } else {
      action.States.forEach((state, stateIndex) => {
        if (!state || typeof state !== "object") return;
        pushImage(imageRefs, warnings, state, "Image", "key", `Action ${actionId} state ${stateIndex}`);
        pushImage(imageRefs, warnings, state, "MultiActionImage", "key", `Action ${actionId} state ${stateIndex}`);
        if (state.Image == null || state.Image === "") {
          warnings.push(
            item("state-image-missing", `Action ${actionId} state ${stateIndex} has no Image.`, { action: action.UUID }),
          );
        }
      });
    }

    pushImage(imageRefs, warnings, action, "Icon", "key", `Action ${actionId}`);
  });

  if (sawKnob) {
    notes.push(
      item(
        "knob-behavior",
        "On Stream Dock models that have knobs, DialUp is sent immediately after DialDown, so a press-and-hold cannot be told apart from a click. touchTap is not emitted. The M18 has no knobs at all.",
      ),
    );
  }

  pushImage(imageRefs, warnings, manifest, "Icon", "catalog", "Plugin");
  pushImage(imageRefs, warnings, manifest, "CategoryIcon", "catalog", "Category");

  if (!manifest.Name) {
    manifest.Name = manifest.UUID || "Converted plugin";
    warnings.push(item("name-missing", `Name was missing. Set it to "${manifest.Name}".`));
  }
  if (!manifest.Author) {
    manifest.Author = "Unknown";
    warnings.push(item("author-missing", 'Author was missing. Set it to "Unknown".'));
  }
  if (!manifest.Version) {
    manifest.Version = "0.0.0";
    warnings.push(item("version-missing", "Version was missing. Set it to 0.0.0."));
  }
  if (!manifest.Description) {
    manifest.Description = manifest.Name;
    notes.push(item("description-filled", "Description was missing. Used the plugin name."));
  }
  if (typeof manifest.Icon !== "string" || !manifest.Icon.trim()) {
    warnings.push(item("plugin-icon-missing", "The plugin Icon is missing. The Stream Dock action list may show a blank plugin."));
  }

  return { manifest, warnings, changes, notes, imageRefs, uuidMap };
}

/**
 * Point Node.js plugins at Stream Dock's documented Node 20 runtime.
 * Call this with the original Elgato code paths, before they are rewritten
 * to the launcher.
 */
export function translateNodeRuntime(manifest, codePaths) {
  const changes = [];
  const usesJavaScript = codePaths.some((entry) => entry && /\.(c|m)?js$/i.test(entry));
  const hasNodeBlock = manifest.Nodejs && typeof manifest.Nodejs === "object" && !Array.isArray(manifest.Nodejs);
  if (!usesJavaScript && !hasNodeBlock) return changes;

  const node = hasNodeBlock ? { ...manifest.Nodejs } : {};
  const version = node.Version == null ? "" : String(node.Version);
  if (version !== TARGET.nodeVersion) {
    changes.push(
      item(
        "node-version",
        `Nodejs.Version ${version || "(missing)"} → ${TARGET.nodeVersion}. The Stream Dock guide documents the bundled Node 20 runtime (Node 24 from newer Elgato manifests is not listed).`,
      ),
    );
    node.Version = TARGET.nodeVersion;
  }
  manifest.Nodejs = node;
  return changes;
}

/**
 * Keep declared OS rows. Add a macOS row when the plugin can actually start
 * on a Mac and the Elgato manifest forgot one.
 */
export function translateOperatingSystems(manifest, { canRunOnMac }) {
  const warnings = [];
  const changes = [];
  const original = Array.isArray(manifest.OS) ? manifest.OS : null;
  const cleaned = [];

  if (!original) {
    if (canRunOnMac) cleaned.push({ Platform: "mac", MinimumVersion: TARGET.macMinimum });
    cleaned.push({ Platform: "windows", MinimumVersion: TARGET.windowsMinimum });
    changes.push(
      item(
        "os-defaulted",
        canRunOnMac
          ? `OS was missing. Declared macOS ${TARGET.macMinimum} and Windows ${TARGET.windowsMinimum}.`
          : `OS was missing. Declared Windows ${TARGET.windowsMinimum} only, because no macOS entry point was found.`,
      ),
    );
  } else {
    for (const entry of original) {
      if (!entry || typeof entry.Platform !== "string") {
        warnings.push(item("os-invalid", "Dropped an OS entry that had no Platform."));
        continue;
      }
      const platform = entry.Platform.toLowerCase();
      if (platform !== "mac" && platform !== "windows") {
        warnings.push(
          item(
            "os-unknown",
            `OS platform "${entry.Platform}" is not mac or windows. It was kept, but Stream Dock samples only list those two.`,
          ),
        );
        cleaned.push({ ...entry });
        continue;
      }
      cleaned.push({ ...entry, Platform: platform });
    }
  }

  const hasMac = cleaned.some((entry) => entry.Platform === "mac");
  if (!hasMac && canRunOnMac) {
    cleaned.unshift({ Platform: "mac", MinimumVersion: TARGET.macMinimum });
    changes.push(
      item(
        "os-mac-added",
        `Added macOS ${TARGET.macMinimum} to OS so Stream Dock on a Mac will offer this plugin. The Elgato manifest did not list mac.`,
      ),
    );
  }
  if (!hasMac && !canRunOnMac) {
    warnings.push(
      item(
        "windows-only",
        "This plugin has no macOS code path. OS was not given a mac row, so Stream Dock on a Mac will not load it. A Windows-only native binary cannot be converted automatically.",
      ),
    );
  }

  manifest.OS = cleaned;
  return { warnings, changes };
}
