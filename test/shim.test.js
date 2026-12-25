import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const shim = require("../src/runtime/deckmate-streamdock-shim.cjs");

test("translates setFeedback into setTitle and setImage", () => {
  const result = shim.translateOutbound({
    event: "setFeedback",
    context: "ctx",
    payload: {
      title: "Hello",
      icon: "data:image/png;base64,abcd",
      indicator: 40,
      target: 1,
      state: 0,
    },
  });

  assert.equal(result.action, "replace");
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].event, "setTitle");
  assert.equal(result.messages[0].payload.title, "Hello");
  assert.equal(result.messages[0].payload.target, 1);
  assert.equal(result.messages[0].payload.state, 0);
  assert.equal(result.messages[1].event, "setImage");
  assert.equal(result.messages[1].payload.image, "data:image/png;base64,abcd");
  assert.match(result.detail, /indicator/);
});

test("uses value as the title when setFeedback has no title", () => {
  const result = shim.translateOutbound({
    event: "setFeedback",
    context: "ctx",
    payload: { value: 12, indicator: { value: 12 } },
  });
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].event, "setTitle");
  assert.equal(result.messages[0].payload.title, "12");
});

test("drops encoder layout and trigger events", () => {
  assert.equal(shim.translateOutbound({ event: "setFeedbackLayout", context: "ctx" }).action, "drop");
  assert.equal(shim.translateOutbound({ event: "setTriggerDescription", context: "ctx" }).action, "drop");
  const passthrough = shim.translateOutbound({ event: "setTitle", context: "ctx", payload: { title: "Ok" } });
  assert.equal(passthrough.action, "send");
});

test("patches WebSocket.send", () => {
  class Socket {
    constructor() {
      this.sent = [];
    }

    send(data) {
      this.sent.push(data);
      return this.sent.length;
    }
  }

  shim.install({ WebSocket: Socket });
  const socket = new Socket();
  const dropped = socket.send(JSON.stringify({ event: "setFeedbackLayout", context: "c1", payload: { layout: "$A0" } }));
  assert.equal(dropped, undefined);
  assert.deepEqual(socket.sent, []);

  socket.send(
    JSON.stringify({
      event: "setFeedback",
      context: "c1",
      payload: { title: "Hello", icon: "data:image/png;base64,abcd", target: 0 },
    }),
  );
  assert.equal(JSON.parse(socket.sent[0]).event, "setTitle");
  assert.equal(JSON.parse(socket.sent[1]).event, "setImage");

  socket.send(JSON.stringify({ event: "showOk", context: "c1" }));
  assert.equal(JSON.parse(socket.sent[2]).event, "showOk");
});
