import test from "node:test";
import assert from "node:assert/strict";

import { readUsage, shapeUsage } from "../src/supabase-usage.js";

test("shapeUsage sums the per-service counters and ignores the rest", () => {
  const { series, totals } = shapeUsage({
    result: [
      { timestamp: 1, total_auth_requests: 2, total_realtime_requests: 1, total_rest_requests: 10, total_storage_requests: 99 },
      { timestamp: 2, total_auth_requests: 1, total_rest_requests: 5, junk: "x" },
    ],
  });
  assert.equal(series.length, 2);
  assert.deepEqual(totals, { auth: 3, realtime: 1, rest: 15 });
  assert.deepEqual(shapeUsage(null), { series: [], totals: { auth: 0, realtime: 0, rest: 0 } });
});

test("readUsage: off without a token, status only on failure, token never leaves", async () => {
  const original = globalThis.fetch;
  const env = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_MANAGEMENT_TOKEN: "sbp_secret" };
  try {
    assert.deepEqual(await readUsage({ SUPABASE_URL: env.SUPABASE_URL }), { state: "off" });
    assert.deepEqual(await readUsage({ ...env, SUPABASE_URL: "https://evil.example.com" }), { state: "off" });

    globalThis.fetch = async () => new Response("sbp_secret body", { status: 403 });
    const denied = await readUsage(env);
    assert.deepEqual(denied, { state: "error", status: 403 });

    let seen;
    globalThis.fetch = async (url, init) => {
      seen = { url: String(url), auth: init.headers.Authorization };
      return Response.json({ result: [{ total_rest_requests: 4 }] });
    };
    const ok = await readUsage(env);
    assert.equal(ok.totals.rest, 4);
    assert.ok(seen.url.startsWith("https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/"));
    assert.ok(!JSON.stringify(ok).includes("sbp_"));
  } finally {
    globalThis.fetch = original;
  }
});
