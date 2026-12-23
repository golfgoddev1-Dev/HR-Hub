// Request counts per Supabase service for GET /api/admin/supabase-status, read
// from the Management API with a read-only, single-project token. Only counts
// and a status number leave the Worker; never the token, a URL or a body.

import { timeoutSignal } from "./fetch-timeout.js";

const USAGE_TIMEOUT_MS = 5_000;
const PROJECT_REF = /^[a-z0-9]{20}$/;
// The three counters the endpoint reports that map to a service on the page.
const SERVICE_KEYS = ["auth", "realtime", "rest"];

/** Per-bucket and total counts from usage.api-counts; unknown fields are ignored. */
export function shapeUsage(payload) {
  const rows = Array.isArray(payload?.result) ? payload.result : Array.isArray(payload) ? payload : [];
  const series = rows.map((row) => {
    const bucket = { t: typeof row?.timestamp === "string" || typeof row?.timestamp === "number" ? row.timestamp : null };
    for (const key of SERVICE_KEYS) bucket[key] = 0;
    for (const [field, value] of Object.entries(row ?? {})) {
      const key = SERVICE_KEYS.find((name) => field.toLowerCase().includes(name));
      if (key && Number.isFinite(value) && value >= 0) bucket[key] += value;
    }
    return bucket;
  });
  const totals = Object.fromEntries(SERVICE_KEYS.map((key) => [key, series.reduce((sum, b) => sum + b[key], 0)]));
  return { series, totals };
}

/** { state: "off" } without a token, { state: "error", status } on failure, else { state: "ok", ... }. */
export async function readUsage(env) {
  const token = env.SUPABASE_MANAGEMENT_TOKEN;
  const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(String(env.SUPABASE_URL ?? ""))?.[1];
  if (!token || !ref || !PROJECT_REF.test(ref)) return { state: "off" };
  try {
    const response = await fetch(
      `https://api.supabase.com/v1/projects/${ref}/analytics/endpoints/usage.api-counts?interval=1hr`,
      { headers: { Authorization: `Bearer ${token}` }, signal: timeoutSignal(USAGE_TIMEOUT_MS) }
    );
    if (!response.ok) return { state: "error", status: response.status };
    return { state: "ok", ...shapeUsage(await response.json()) };
  } catch {
    return { state: "error", status: 0 };
  }
}
