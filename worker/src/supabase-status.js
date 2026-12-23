// Probes for GET /api/admin/supabase-status: is each Supabase service answering,
// and how long did it take. Only a name, a state and milliseconds leave the
// Worker; no response body, header, URL or key is ever read or returned.

import { getRequiredEnv } from "./env.js";
import { timeoutSignal } from "./fetch-timeout.js";

export const PROBE_TIMEOUT_MS = 5_000;
/** An answer slower than this is "slow", not "down". Keep in step with src/lib/admin-supabase-status.js. */
export const SLOW_MS = 1_500;

// Realtime must accept a real WebSocket handshake (101): a plain GET on that
// path answers 500 even when the service is healthy.
// shortcut: no channel is joined; add a join if delivery ever needs checking.
export const PROBES = Object.freeze([
  { key: "postgres", path: "/rest/v1/employees?select=id&limit=1", method: "GET", okBelow: 300 },
  { key: "auth", path: "/auth/v1/health", method: "GET", okBelow: 300 },
  { key: "realtime", path: "/realtime/v1/websocket?vsn=1.0.0", method: "GET", okBelow: 102, upgrade: true },
  { key: "gateway", path: "/rest/v1/", method: "HEAD", okBelow: 300 },
]);

// A bad key, a wrong path or a rate limit must never read as healthy.
const ALWAYS_DOWN = new Set([401, 404, 429]);

/** "down" for an error or a status at or above the limit; otherwise ok or slow by time. */
export function probeState(status, ms, okBelow) {
  if (!Number.isInteger(status) || status >= okBelow || ALWAYS_DOWN.has(status)) return "down";
  return ms > SLOW_MS ? "slow" : "ok";
}

async function runProbe(baseUrl, apiKey, probe) {
  const started = Date.now();
  try {
    const response = await fetch(`${baseUrl}${probe.path}`, {
      method: probe.method,
      // The key stays in headers, never in the URL, so it cannot end up in URL logs.
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        ...(probe.upgrade && { Upgrade: "websocket" }),
      },
      signal: timeoutSignal(PROBE_TIMEOUT_MS),
    });
    await response.body?.cancel();
    // An accepted socket is closed at once; only the handshake is measured.
    response.webSocket?.accept();
    response.webSocket?.close();
    const ms = Date.now() - started;
    return { key: probe.key, state: probeState(response.status, ms, probe.okBelow), ms };
  } catch {
    return { key: probe.key, state: "down", ms: Date.now() - started };
  }
}

/** All probes in parallel; never throws on an upstream failure. */
export async function probeSupabase(env) {
  const baseUrl = getRequiredEnv(env, "SUPABASE_URL").trim().replace(/\/+$/, "");
  const apiKey = getRequiredEnv(env, "SUPABASE_SERVICE_ROLE_KEY");
  return Promise.all(PROBES.map((probe) => runProbe(baseUrl, apiKey, probe)));
}
