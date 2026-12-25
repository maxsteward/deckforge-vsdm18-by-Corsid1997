"use strict";

/**
 * Stream Dock launches this file (Node 20, per the plugin manifest).
 * It installs the WebSocket shim, then loads the original plugin entry.
 * process.argv[1] is pointed back at that entry so plugins which locate
 * their own file from argv keep working. -port, -pluginUUID, -registerEvent,
 * and -info are left in place for the plugin.
 */

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

require("./deckmate-streamdock-shim.cjs");

const configPath = path.join(__dirname, "deckmate-launch.json");
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const platform = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : "default";
const chosen = config[platform] || config.default;

if (!chosen || !chosen.entry) {
  console.error("[deckmate] deckmate-launch.json has no entry for this platform.");
  process.exit(1);
}

const entry = path.resolve(__dirname, chosen.entry);
process.argv[1] = entry;

if (chosen.esm) {
  import(pathToFileURL(entry).href).catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  require(entry);
}
