import test from "node:test";
import assert from "node:assert/strict";
import { createApp, NAME } from "../src/server.js";

test("the home page answers", async (t) => {
  const app = createApp().listen(0);
  t.after(() => app.close());
  await new Promise((ready) => app.once("listening", ready));
  const res = await fetch(`http://localhost:${app.address().port}/`);
  assert.deepEqual(await res.json(), { app: NAME, status: "ok" });
});
