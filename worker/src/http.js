// Request helpers shared by every route file (TD-08).
//
// Each helper below used to be copy-pasted into up to 21 files, so a fix had to
// be applied again and again and the copies could drift. The bodies are the
// known-good copies; the only per-route value is the body-size limit, which the
// caller passes to readStrictJson.

// Same set as Express's z.uuid(): versions 1-8 with an RFC variant, plus the
// nil and max UUIDs, case-insensitive.
export const UUID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isJsonContentType(value) {
  if (typeof value !== "string") return false;
  return value.split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * Logs only one fixed token for the error (its code, else its name); never a
 * body, a row or a person's data. The token stays a plain string so a captured
 * log line still shows it. A caller that needs one more named field (the
 * database constraint on a refused write) passes it as `extra`; every other
 * caller logs exactly the token, with no extra field.
 */
export function logError(scope, error, extra) {
  const token = error?.code ?? error?.name ?? null;
  if (!extra) {
    console.error(scope, token);
    return;
  }
  const detail = {};
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== null) detail[key] = value;
  }
  if (Object.keys(detail).length === 0) console.error(scope, token);
  else console.error(scope, token, detail);
}

/** Turns a { error: { code } } db result into a throw so the route answers 500. */
export function ensureOk(result) {
  if (result && result.error) {
    const error = new Error("database write failed");
    error.code = result.error.code;
    throw error;
  }
  return result;
}

/** Body limit for a route that does not say otherwise. */
export const DEFAULT_MAX_BODY_BYTES = 4 * 1024;

/**
 * JSON object body, at most maxBytes, no other content type accepted. An empty
 * body returns {} when emptyAsObject is set (routes that treat "no body" as an
 * empty edit) and null otherwise.
 */
export async function readStrictJson(c, { maxBytes = DEFAULT_MAX_BODY_BYTES, emptyAsObject = false } = {}) {
  if (!isJsonContentType(c.req.header("Content-Type"))) return null;

  const declaredLength = Number(c.req.header("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return null;

  let text;
  try {
    text = await c.req.text();
  } catch {
    return null;
  }
  if (new TextEncoder().encode(text).length > maxBytes) return null;
  if (emptyAsObject && text.trim().length === 0) return {};
  if (!emptyAsObject && text.trim().length === 0) return null;

  try {
    const parsed = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
