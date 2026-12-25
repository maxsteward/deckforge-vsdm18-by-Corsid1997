const fs = require("fs");
const path = require("path");

fs.writeFileSync(
  path.join(__dirname, "..", "argv-capture.json"),
  JSON.stringify({ argv1: process.argv[1], argv: process.argv.slice(2) }),
);

const ACTION = "com.Example.Counter.Increment";

function handle(message) {
  if (message.event === "touchTap") return "touch";
  if (message.event === "dialDown" || message.event === "dialUp" || message.event === "dialRotate") return "dial";
  return null;
}

function publish(websocket, context) {
  websocket.send(
    JSON.stringify({
      event: "setFeedback",
      context,
      payload: {
        title: "1",
        icon: "data:image/png;base64,qqqq",
        indicator: { value: 50 },
      },
    }),
  );
  websocket.send(
    JSON.stringify({
      event: "setFeedbackLayout",
      context,
      payload: { layout: "$B1" },
    }),
  );
  websocket.send(
    JSON.stringify({
      event: "setTriggerDescription",
      context,
      payload: { rotate: "Change count" },
    }),
  );
}

module.exports = { ACTION, handle, publish };
