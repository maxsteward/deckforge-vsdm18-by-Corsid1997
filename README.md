# DeckForge

DeckForge is a browser-based macro pad controller for the VSD Inside M18 / Mirabox Stream Dock: a React app plus a Node.js bridge with WebHID support.

This fork adds **deckmate**, a converter that turns an Elgato Stream Deck plugin into a plugin the Stream Dock app can install on an M18.

## Convert a plugin

Requires Node.js 20 or newer. That is the Node runtime Stream Dock documents, and it is what the converted plugin asks the host to use. On an Apple Silicon Mac, install Node from [nodejs.org](https://nodejs.org/) or Homebrew (`brew install node`). No Xcode or Python build step is required: image resizing uses `sharp` prebuilds, including `@img/sharp-darwin-arm64`.

```bash
npm install
npx deckmate convert /path/to/com.example.plugin.sdPlugin --out dist
npx deckmate convert /path/to/com.example.plugin.streamDeckPlugin --out dist
```

`<input>` is either an unpacked `.sdPlugin` folder or a `.streamDeckPlugin` archive (a zip, which is how Elgato ships plugins).

The command writes four things:

| Output | What it is |
| --- | --- |
| `dist/<uuid>.sdPlugin/` | The converted plugin folder. |
| `dist/<uuid>.sdPlugin.zip` | That folder zipped, with the `.sdPlugin` directory as the single top-level entry. |
| `dist/install/<uuid>.sdPlugin` | The same zip, saved without a `.zip` suffix. This is the double-click installer described in the MiraBox packaging tutorial. It sits in `install/` so the file and the folder can both exist. |
| `dist/<uuid>.sdPlugin.conversion-report.json` | Every change, note, and warning from the run. |

The same report is printed in the terminal. Warnings do not fail the conversion. A missing manifest, a broken archive, or an output directory placed inside the input plugin does.

`--json` prints the report as JSON. `--no-package` skips the zip and the installer. `--no-shim` skips the WebSocket compatibility shim.

### Install on a Mac

Quit Stream Dock, then copy the folder (not the installer file) into the plugins directory and reopen the app:

```bash
PLUGINS="$HOME/Library/Application Support/HotSpot/StreamDock/plugins"
mkdir -p "$PLUGINS"
rm -rf "$PLUGINS/com.example.plugin.sdPlugin"
cp -R dist/com.example.plugin.sdPlugin "$PLUGINS/"
```

Windows uses `%APPDATA%\HotSpot\StreamDock\plugins\`.

You can also double-click `dist/install/<uuid>.sdPlugin` while Stream Dock is installed. If the file opens as a zip, the suffix was not removed or Stream Dock is not the handler for that name. Copying the folder is the reliable path.

JavaScript plugins log to the Stream Dock developer console at <http://localhost:23519>. The porting guide's Node inspector block is preserved when the source manifest already has `Nodejs.Debug`:

```json
"Nodejs": {
  "Debug": "--inspect=127.0.0.1:9233",
  "Version": "20"
}
```

Attach from `chrome://inspect` if you opt into that flag yourself. The converter does not add it.

## What the converter changes

The M18, from the VSD Creator device specification and `StreamDockM18` in the VSDinside device SDK, is an 18-key LCD panel. Key art is 64×64. The screen is 480×272. There are no rotary knobs. The device driver uploads images for logical keys 1–15 and uses separate hardware codes for keys 16–18; Stream Dock places actions, and this tool does not remap key indexes.

Stream Dock's plugin package is still a `.sdPlugin` folder with `manifest.json`, a code entry, a Property Inspector (HTML), and icons. The host speaks the same WebSocket registration as Stream Deck (`-port`, `-pluginUUID`, `-registerEvent`, `-info`, then a register event). The differences the porting guide calls out are applied as follows.

- **Action UUIDs** are lowercased in the manifest, in localization files, and in plugin source. Stream Deck lowercases UUIDs before the plugin sees them. Stream Dock sends them as written, so mixed-case comparisons in plugin code would miss. The plugin id becomes the output folder name.
- **`Encoder` becomes `Knob`.** The `Encoder` object (layout, background, icon, stack color, trigger descriptions) is removed. Stream Dock knobs do not have those fields.
- **`Neo` is removed.** That controller belongs to Stream Deck Neo.
- **`Keypad` and `Information` are kept.** `Information` is a Stream Dock controller, but the M18 has no separate information panel, so the report warns that the action only fits models that have one.
- **Omitted `Controllers`** becomes `["Keypad"]`, which is Stream Deck's default.
- **Icons** referenced by the manifest are rasterized to 64×64 PNG under `m18-icons/`. Paths in the manifest gain a real extension (Elgato paths usually omit one and rely on `file.png` plus `file@2x.png`). SVG is preferred, then the `@2x` raster, then the 1× file. Originals stay in the package because plugin code may load them by path. Animated GIFs become a still of the first frame, with a warning. The plugin host accepts PNG. The device SDK is what turns a key image into 64×64 JPEG on the way to the panel, so the package is not pre-flattened to JPEG (that would throw away transparency in the action list).
- **`Software.MinimumVersion`** values that look like Elgato app releases (major 4 through 9, such as `6.5`) become `2.10.179.426`. That is the Stream Dock floor cited with the upstream manifest reference. Existing Stream Dock versions (`2.9`, `2.10.179.426`, `3.10.188.226`) are kept.
- **`SDKVersion`** becomes `1`, which is what the VSD and MiraBox samples ship. The guide does not mention this field. The samples do.
- **`Nodejs.Version`** becomes `"20"` when the plugin has a JavaScript entry or an existing `Nodejs` block. The guide's debug example uses Node 20. Elgato's newer `"24"` is not listed for Stream Dock.
- **`CodePath` / `CodePathMac` / `CodePathWin`.** JavaScript entries are started through `deckmate-launch.cjs`, which loads the shim and then the original file. `process.argv[1]` is pointed back at the original file so plugins that locate themselves from argv keep working. `-port`, `-pluginUUID`, `-registerEvent`, and `-info` are untouched. A missing Mac or Windows path is filled with the launcher when the original entry is JavaScript, matching the official Node sample (those manifests set `CodePathMac` and `CodePathWin` explicitly). A `package.json` of `"type": "commonjs"` is added when the plugin does not already have one, so Node does not treat the plugin as an ES module just because a parent folder is one.
- **Property Inspector HTML** gets the same shim as the first script in `<head>`. `connectElgatoStreamDeckSocket` is left alone: Stream Dock calls that function by name.
- **Localization JSON** such as `en.json` is copied, and UUID keys are lowercased.
- **Profiles** are removed from the manifest, and `.streamDeckProfile` files are removed from the folder. Stream Deck device-type ids do not map onto Stream Dock profiles.
- **`ApplicationsToMonitor`** is copied through. The protocol includes `applicationDidLaunch` and `applicationDidTerminate`, but bundle ids are not rewritten.

### WebSocket shim

`deckmate-streamdock-shim.cjs` (and a `.js` copy for HTML pages) patches `WebSocket.send`, including Node's `require("ws")`.

| Plugin sends | Stream Dock sees |
| --- | --- |
| `setFeedback` with `title` | `setTitle` |
| `setFeedback` with `value` or a numeric `indicator`, and no `title` | `setTitle` using that number. This is a fallback so the key is not blank. |
| `setFeedback` with `icon`, `image`, or `background` set to a data-URL or an image path | `setImage` |
| `setFeedbackLayout` | nothing (logged once) |
| `setTriggerDescription` | nothing (logged once) |
| anything else (`setImage`, `setTitle`, `showOk`, `setSettings`, …) | unchanged |

Indicator bars and other layout widgets have no M18 equivalent. The shim logs them once and drops them. `touchTap` is not emitted by Stream Dock (the porting guide's comment thread calls this out for the N4; the M18 has no touch strip). On models that have knobs, `dialUp` arrives immediately after `dialDown`, so a press-and-hold cannot be told apart from a click. The shim cannot fix either of those; the report warns when the source listens for them.

## What it will not do

These show up as warnings. The rest of the plugin is still written.

- **Native binaries** (`.exe`, Mach-O, ELF) are copied and not rewritten. A Windows `CodePathWin` will not run on macOS. A Mach-O slice that is only x86_64 needs Rosetta on Apple Silicon. `setFeedback` inside that binary is unchanged.
- **Python sources** are not instrumented. Stream Dock does not launch `.py` files; the Python SDK ships a packaged executable.
- **Shell-script entries** are copied as-is. The shim runs only when the host starts `deckmate-launch.cjs`.
- **Knob-only actions** stay in the package for Stream Dock models that have dials. The M18 cannot place them on a key.
- **Encoder layouts** (`$A0`, `$B1`, custom layout JSON, touch backgrounds) are not converted into key art.
- **Elgato `sdpi-*` Property Inspector components** are copied when the script is inside the plugin, but Stream Dock does not ship Elgato's styles. The page still loads.
- **`node_modules`** is copied and not scanned. The launcher still patches `WebSocket.send`, which covers JavaScript that sends through the `ws` package. A native addon that opens its own socket is not patched.
- **Dynamic images** passed to `setImage` at runtime are not resized. Manifest icons are.
- **Open profiles, multi-actions that depend on encoder layouts, and hardware-specific Elgato devices** (Stream Deck +, Neo, pedals) are not given M18 equivalents.

## Try the sample

`fixtures/com.example.counter.sdPlugin` is a small Elgato-style plugin: mixed-case UUIDs, a keypad action with an encoder layout, a knob-only action, `@2x` icons, a Property Inspector, a localization file, a Stream Deck profile, Node 24, and a Windows `.exe` beside the JavaScript entry.

```bash
npm test
npx deckmate convert fixtures/com.example.counter.sdPlugin --out dist
```

`npm test` converts that fixture, checks the manifest, checks that the blue `@2x` icon won over the red 1× icon, runs the generated launcher, and converts the same fixture from a `.streamDeckPlugin` zip.

## Layout

```text
bin/deckmate.js              CLI
src/convert.js               orchestration
src/manifest.js              manifest translation
src/icons.js                 64×64 icon rasterization
src/runtime/deckmate-launch.cjs
src/runtime/deckmate-streamdock-shim.cjs
fixtures/com.example.counter.sdPlugin
```

`convertPlugin(input, { outDir, package, shim })` is exported from `src/index.js` for anything that wants to call the converter without the CLI. This repo does not yet contain the DeckForge React UI, so the entry point is the CLI.
