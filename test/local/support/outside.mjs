// Loaded first by the command and the server it starts (node --import): what they fetch
// goes to the test, nothing else leaves this computer, and the clock can be ahead.
import { writeFileSync } from "node:fs";
import { Socket } from "node:net";

const { TEST_OUTSIDE, TEST_PID, TEST_AHEAD_MS = "0" } = process.env;

if (process.argv[1].endsWith("daemon.js")) writeFileSync(TEST_PID, String(process.pid));

const { fetch } = globalThis;
globalThis.fetch = async (url, { method = "GET", headers, body, signal } = {}) => fetch(TEST_OUTSIDE, { method: "POST", headers: { ...headers, "x-method": method, "x-url": String(url) }, body, signal });

const { connect } = Socket.prototype;
Socket.prototype.connect = function (...args) {
  const to = [args[0]].flat()[0];
  if (!to?.path && to?.host !== "127.0.0.1" && typeof to !== "string") throw new Error("Blocked by the test");
  return connect.apply(this, args);
};

const ahead = Number(TEST_AHEAD_MS);
if (ahead) {
  const { Date } = globalThis;
  globalThis.Date = class extends Date {
    constructor(...args) {
      super(...(args.length ? args : [Date.now() + ahead]));
    }
    static now() {
      return Date.now() + ahead;
    }
  };
}
