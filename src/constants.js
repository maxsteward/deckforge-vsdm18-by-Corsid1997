/**
 * Stream Dock M18 facts the converter applies.
 *
 * Key and screen sizes come from the VSD Creator device specification
 * (creator.key123.vip WebSocket overview and events-sent tables) and from
 * StreamDockM18.key_image_format / touchscreen_image_format in the VSDinside
 * device SDK: 64×64 keys and a 480×272 screen. Plugin packages still ship
 * PNG (the host accepts PNG, JPG, and SVG). The device SDK is what turns a
 * key image into 64×64 JPEG on the way to the panel.
 *
 * Knob naming, lowercase UUIDs, and the missing setFeedback / setFeedbackLayout
 * events come from the VSD Inside porting guide (13 November 2025).
 *
 * Software.MinimumVersion 2.10.179.426 is the floor cited with the upstream
 * manifest reference in Stream Dock protocol notes. Official samples also use
 * "2.9" and "3.10.188.226". Versions that look like Elgato app releases
 * (major 4 through 9, such as "6.5") are replaced with that floor.
 *
 * The double-click installer follows the MiraBox plugin-builder tutorial:
 * a zip whose top entry is the .sdPlugin folder, saved without a .zip suffix.
 * The folder and that file cannot share one directory, so the installer is
 * written under dist/install/.
 */
export const TARGET = {
  device: "Stream Dock M18",
  keySize: 64,
  screenWidth: 480,
  screenHeight: 272,
  keyCount: 18,
  hasKnobs: false,
  softwareMinimumVersion: "2.10.179.426",
  nodeVersion: "20",
  sdkVersion: 1,
  macMinimum: "10.15",
  windowsMinimum: "10",
};

export const TEXT_EXTENSIONS = new Set([
  ".js",
  ".cjs",
  ".mjs",
  ".html",
  ".htm",
  ".json",
  ".py",
  ".css",
  ".txt",
  ".md",
  ".xml",
  ".vue",
  ".ts",
  ".tsx",
  ".jsx",
  ".cs",
  ".cpp",
  ".cc",
  ".h",
  ".hpp",
  ".mm",
  ".swift",
  ".rb",
  ".php",
  ".lua",
  ".ps1",
  ".sh",
  ".bat",
  ".cmd",
  ".plist",
]);
