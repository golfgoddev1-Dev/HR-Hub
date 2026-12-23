// probeSupabase / probeState: states, and that nothing but key, state and ms is returned.
import test from "node:test";
import assert from "node:assert/strict";

import { PROBES, SLOW_MS, probeState, probeSupabase } from "../src/supabase-status.js";

test("probeState: ok, slow, down", () => {
  assert.equal(probeState(200, 10, 300), "ok");
  assert.equal(probeState(200, SLOW_MS + 1, 300), "slow");
  assert.equal(probeState(500, 10, 500), "down");
  assert.equal(probeState(404, 10, 300), "down");
  assert.equal(probeState(426, 10, 500), "ok");
  assert.equal(probeState(401, 10, 500), "down");
  assert.equal(probeState(429, 10, 500), "down");
  assert.equal(probeState(undefined, 10, 500), "down");
});

test("probeSupabase: one result per probe, no body or key leaks, errors become down", async () => {
  const original = globalThis.fetch;
  let closed = false;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/realtime/")) {
      assert.equal(init.headers.Upgrade, "websocket");
      assert.ok(!String(input).includes("secret-key"));
      // Node's Response cannot carry 101, so the handshake reply is a plain object.
      return { status: 101, body: null, webSocket: { accept() {}, close() { closed = true; } } };
    }
    if (String(input).includes("/auth/")) throw new Error("secret-key-in-message");
    return new Response("secret-body", { status: 200 });
  };
  try {
    const env = { SUPABASE_URL: "https://x.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "secret-key" };
    const result = await probeSupabase(env);
    assert.deepEqual(result.map((r) => r.key), PROBES.map((p) => p.key));
    assert.equal(result.find((r) => r.key === "auth").state, "down");
    assert.equal(result.find((r) => r.key === "postgres").state, "ok");
    assert.equal(result.find((r) => r.key === "realtime").state, "ok");
    assert.ok(closed);
    assert.ok(!JSON.stringify(result).includes("secret"));
    for (const r of result) assert.deepEqual(Object.keys(r).sort(), ["key", "ms", "state"]);
  } finally {
    globalThis.fetch = original;
  }
});
