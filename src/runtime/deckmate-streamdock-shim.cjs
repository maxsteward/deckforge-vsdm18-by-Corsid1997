"use strict";

/**
 * Runtime shim for Elgato Stream Deck plugins running under Stream Dock.
 *
 * The VSD Inside porting guide says Stream Dock has no setFeedback or
 * setFeedbackLayout events (use setImage), and no encoder trigger descriptions.
 * This file patches WebSocket.send so those calls become setTitle / setImage
 * when the payload has something the M18 can show. Indicator bars and other
 * layout widgets are dropped. Dial timing and touchTap are host behavior and
 * are not rewritten here.
 *
 * Loaded as a classic script by Property Inspector pages and as CommonJS by
 * deckmate-launch.cjs. Both hosts get the same translation.
 */
(function (root) {
  var RUNTIME = {
    setFeedback:
      "setFeedback is not supported on Stream Dock. It was rewritten to setTitle and, when an image was present, setImage.",
    setFeedbackLayout:
      "setFeedbackLayout is not supported on Stream Dock and was ignored. Use setImage to change the key picture.",
    setTriggerDescription:
      "setTriggerDescription is not supported on Stream Dock and was ignored.",
  };

  var warned = Object.create(null);

  function warnOnce(code, detail) {
    var key = code + "|" + (detail || "");
    if (warned[key]) return;
    warned[key] = true;
    try {
      console.warn("[deckmate] " + (detail || code));
    } catch (error) {
      /* ignore hosts without console */
    }
  }

  function fallbackTitle(payload) {
    if (typeof payload.title === "string") return payload.title;
    if (typeof payload.value === "string" || typeof payload.value === "number") return String(payload.value);
    if (typeof payload.indicator === "number") return String(payload.indicator);
    if (payload.indicator && typeof payload.indicator.value === "number") return String(payload.indicator.value);
    return null;
  }

  function pickImage(payload) {
    var keys = ["icon", "image", "background"];
    for (var index = 0; index < keys.length; index += 1) {
      var value = payload[keys[index]];
      if (typeof value !== "string" || !value.trim()) continue;
      if (value.indexOf("data:image/") === 0 || /\.(png|jpe?g|gif|webp|svg|bmp)(\?.*)?$/i.test(value)) {
        return value;
      }
    }
    return null;
  }

  function translateOutbound(message) {
    if (!message || typeof message !== "object" || typeof message.event !== "string") {
      return { action: "send", messages: [message] };
    }

    if (message.event === "setFeedbackLayout") {
      return { action: "drop", messages: [], warning: "setFeedbackLayout", detail: RUNTIME.setFeedbackLayout };
    }

    if (message.event === "setTriggerDescription") {
      return {
        action: "drop",
        messages: [],
        warning: "setTriggerDescription",
        detail: RUNTIME.setTriggerDescription,
      };
    }

    if (message.event === "setFeedback") {
      var payload = message.payload && typeof message.payload === "object" ? message.payload : {};
      var messages = [];
      var title = fallbackTitle(payload);
      if (title != null) {
        var titlePayload = { title: title, target: payload.target != null ? payload.target : 0 };
        if (payload.state != null) titlePayload.state = payload.state;
        messages.push({ event: "setTitle", context: message.context, payload: titlePayload });
      }
      var image = pickImage(payload);
      if (image) {
        var imagePayload = { image: image, target: payload.target != null ? payload.target : 0 };
        if (payload.state != null) imagePayload.state = payload.state;
        messages.push({ event: "setImage", context: message.context, payload: imagePayload });
      }

      var lossy = [];
      if (payload.indicator != null) lossy.push("indicator");
      if (payload.value != null && typeof payload.title === "string") lossy.push("value");
      var handled = { title: 1, value: 1, indicator: 1, icon: 1, image: 1, background: 1, target: 1, state: 1 };
      Object.keys(payload).forEach(function (key) {
        if (!handled[key]) lossy.push(key);
      });

      return {
        action: messages.length ? "replace" : "drop",
        messages: messages,
        warning: "setFeedback",
        detail: lossy.length ? RUNTIME.setFeedback + " Dropped layout fields: " + lossy.join(", ") + "." : RUNTIME.setFeedback,
      };
    }

    return { action: "send", messages: [message] };
  }

  function asText(data) {
    if (typeof data === "string") return data;
    if (typeof Buffer !== "undefined" && Buffer.isBuffer && Buffer.isBuffer(data)) return data.toString("utf8");
    if (typeof Uint8Array !== "undefined" && data instanceof Uint8Array) {
      try {
        return new TextDecoder().decode(data);
      } catch (error) {
        return null;
      }
    }
    return null;
  }

  function patchPrototype(Ctor) {
    if (!Ctor || !Ctor.prototype || typeof Ctor.prototype.send !== "function" || Ctor.prototype.__deckmatePatched) {
      return;
    }
    var original = Ctor.prototype.send;
    Ctor.prototype.send = function deckmateSend(data) {
      var rest = Array.prototype.slice.call(arguments, 1);
      var text = asText(data);
      if (text == null) return original.apply(this, arguments);
      var result;
      try {
        result = translateOutbound(JSON.parse(text));
      } catch (error) {
        return original.apply(this, arguments);
      }
      if (result.warning) warnOnce(result.warning, result.detail);
      if (result.action === "send") return original.apply(this, [data].concat(rest));
      var last;
      for (var index = 0; index < result.messages.length; index += 1) {
        last = original.apply(this, [JSON.stringify(result.messages[index])].concat(rest));
      }
      return last;
    };
    Ctor.prototype.__deckmatePatched = true;
  }

  function hookRequire() {
    if (typeof require !== "function") return;
    var Module;
    try {
      Module = require("module");
    } catch (error) {
      return;
    }
    if (!Module || !Module.prototype || Module.prototype.require.__deckmate) return;
    var original = Module.prototype.require;
    function hooked(id) {
      var exported = original.apply(this, arguments);
      if (id === "ws" || (typeof id === "string" && /(^|\/)ws$/.test(id))) {
        if (typeof exported === "function") patchPrototype(exported);
        if (exported && typeof exported.WebSocket === "function") patchPrototype(exported.WebSocket);
      }
      return exported;
    }
    hooked.__deckmate = true;
    Module.prototype.require = hooked;
  }

  function install(target) {
    var scope = target || root;
    if (scope && scope.WebSocket) patchPrototype(scope.WebSocket);
    hookRequire();
  }

  var api = {
    translateOutbound: translateOutbound,
    install: install,
  };
  root.DeckmateStreamDockShim = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  install(root);
})(typeof globalThis !== "undefined" ? globalThis : this);
