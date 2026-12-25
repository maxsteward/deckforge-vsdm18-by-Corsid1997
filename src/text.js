import path from "node:path";

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Replace manifest UUIDs in plugin source. Match is case-insensitive and
 * does not fire inside a longer dotted identifier, so
 * com.example.counter does not eat com.example.counter.increment.
 */
export function replaceUuids(text, uuidMap) {
  const groups = new Map();
  for (const [from, to] of uuidMap) {
    if (typeof from !== "string" || typeof to !== "string" || !from) continue;
    const key = from.toLowerCase();
    const current = groups.get(key);
    if (!current || from.length > current.from.length) groups.set(key, { from, to });
  }

  const pairs = [...groups.values()].sort((left, right) => right.from.length - left.from.length);
  let output = text;
  let replacements = 0;
  for (const pair of pairs) {
    const expression = new RegExp(`(?<![A-Za-z0-9.])${escapeRegExp(pair.from)}(?![A-Za-z0-9.])`, "gi");
    output = output.replace(expression, (match) => {
      if (match !== pair.to) replacements += 1;
      return pair.to;
    });
  }
  return { text: output, replacements };
}

export function injectShim(html, scriptSrc) {
  if (html.includes("data-deckmate-shim")) return { html, injected: false };
  const tag = `<script src="${scriptSrc}" data-deckmate-shim="1"></script>`;
  if (/<head[^>]*>/i.test(html)) {
    return { html: html.replace(/<head[^>]*>/i, (match) => `${match}\n${tag}`), injected: true };
  }
  if (/<html[^>]*>/i.test(html)) {
    return { html: html.replace(/<html[^>]*>/i, (match) => `${match}\n${tag}`), injected: true };
  }
  return { html: `${tag}\n${html}`, injected: true };
}

export function scriptSrc(fromFile, shimFile) {
  let relative = path.relative(path.dirname(fromFile), shimFile).split(path.sep).join("/");
  if (!relative.startsWith(".")) relative = `./${relative}`;
  return relative;
}

const SCAN_RULES = [
  {
    code: "setFeedbackLayout",
    re: /setFeedbackLayout/,
    shim: (file) =>
      `${file}: calls setFeedbackLayout. The shim ignores that event. Stream Dock has no encoder layout; update the key with setImage.`,
    plain: (file) =>
      `${file}: calls setFeedbackLayout. No shim was installed for this plugin, and Stream Dock ignores the event. Replace it with setImage yourself.`,
  },
  {
    code: "setFeedback",
    re: /setFeedback(?!Layout)/,
    shim: (file) =>
      `${file}: calls setFeedback. The shim rewrites it to setTitle and, when the payload includes an icon or data-URL image, setImage. Indicator bars and other layout widgets are dropped.`,
    plain: (file) =>
      `${file}: calls setFeedback. No shim was installed, and Stream Dock ignores setFeedback. Send setImage and setTitle instead.`,
  },
  {
    code: "touchTap",
    re: /touchTap/,
    shim: (file) =>
      `${file}: listens for touchTap. Stream Dock does not emit touchTap (called out for the N4 on the porting guide, and the M18 has no touch strip), so this path never runs.`,
    plain: (file) =>
      `${file}: listens for touchTap. Stream Dock does not emit that event, and the M18 has no touch strip.`,
  },
  {
    code: "setTriggerDescription",
    re: /setTriggerDescription/,
    shim: (file) =>
      `${file}: calls setTriggerDescription. The shim drops it. Stream Dock knobs have no touch or rotate trigger descriptions.`,
    plain: (file) => `${file}: calls setTriggerDescription, which Stream Dock does not support.`,
  },
  {
    code: "dial-events",
    re: /\bdial(?:Rotate|Down|Up)\b/,
    shim: (file) =>
      `${file}: handles dialRotate, dialDown, or dialUp. The M18 has no knobs. On Stream Dock models that do, DialUp arrives immediately after DialDown, so press-and-hold gestures do not work.`,
    plain: (file) =>
      `${file}: handles dial events. The M18 has no knobs, and DialUp is not a distinct release on models that have them.`,
  },
  {
    code: "sdpi",
    re: /sdpi-components|<\/?sdpi-/i,
    shim: (file) =>
      `${file}: uses Elgato Property Inspector components (sdpi). Local scripts are copied. Stream Dock's inspector is a plain HTML webview and does not ship Elgato's component styles.`,
    plain: (file) =>
      `${file}: uses Elgato Property Inspector components (sdpi), which Stream Dock does not style.`,
  },
];

export function scanSource(text, file, shimInstalled) {
  const warnings = [];
  for (const rule of SCAN_RULES) {
    if (!rule.re.test(text)) continue;
    warnings.push({
      code: rule.code,
      message: (shimInstalled ? rule.shim : rule.plain)(file),
      file,
    });
  }
  return warnings;
}
