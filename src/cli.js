import { convertPlugin } from "./convert.js";
import { formatReport } from "./report.js";

const HELP = `deckmate — convert an Elgato Stream Deck plugin for the Stream Dock M18

Usage:
  deckmate convert <plugin> [--out dir]
  deckmate <plugin> [--out dir]

<input> is a .sdPlugin folder or a .streamDeckPlugin archive (a zip).

Options:
  -o, --out <dir>   Directory for the converted plugin (default: dist)
  --no-package      Do not write the zip or the double-click installer
  --no-shim         Do not inject the WebSocket compatibility shim
  --json            Print the conversion report as JSON
  -h, --help        Show this help
  -v, --version     Print the version

The converter writes:
  <out>/<uuid>.sdPlugin/                 folder to copy into Stream Dock's plugins directory
  <out>/<uuid>.sdPlugin.zip              same folder, zipped, with the folder as the top entry
  <out>/install/<uuid>.sdPlugin          that zip saved without a .zip suffix (double-click installer)
  <out>/<uuid>.sdPlugin.conversion-report.json

macOS install folder:
  ~/Library/Application Support/HotSpot/StreamDock/plugins/
`;

function parseArgs(argv) {
  const args = {
    command: "convert",
    positional: [],
    outDir: "dist",
    package: true,
    shim: true,
    json: false,
    help: false,
    version: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") args.help = true;
    else if (token === "--version" || token === "-v") args.version = true;
    else if (token === "--json") args.json = true;
    else if (token === "--no-package") args.package = false;
    else if (token === "--no-shim") args.shim = false;
    else if (token === "--out" || token === "-o") {
      const value = argv[index + 1];
      if (!value) throw new Error(`${token} needs a directory.`);
      args.outDir = value;
      index += 1;
    } else if (token === "convert") args.command = "convert";
    else if (token.startsWith("-")) throw new Error(`Unknown option ${token}.`);
    else args.positional.push(token);
  }
  return args;
}

export async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`error: ${error.message}\n\n${HELP}`);
    return 1;
  }

  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (args.version) {
    process.stdout.write("1.0.0\n");
    return 0;
  }
  if (args.positional.length !== 1) {
    process.stderr.write(`error: give one .sdPlugin folder or .streamDeckPlugin archive.\n\n${HELP}`);
    return 1;
  }

  try {
    const report = await convertPlugin(args.positional[0], {
      outDir: args.outDir,
      package: args.package,
      shim: args.shim,
    });
    if (args.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else process.stdout.write(formatReport(report));
    return report.ok ? 0 : 1;
  } catch (error) {
    if (args.json) process.stdout.write(`${JSON.stringify({ ok: false, error: error.message }, null, 2)}\n`);
    else process.stderr.write(`error: ${error.message}\n`);
    return 1;
  }
}
