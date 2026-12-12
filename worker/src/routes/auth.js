// Auth routes, mounted at /api/auth by src/app.js.
// PINs are stored as HMAC-SHA256 with the pepper; no bcrypt, no plaintext.

import { Hono } from "hono";

import { getRequiredEnv } from "../env.js";
import { hmacSha256Hex, sha256Hex, timingSafeEqualHex } from "../crypto.js";
import { nationalIdHash, normalizeNationalId } from "../national-id.js";
import {
  parseCookies,
  serializeCookie,
  sessionCookieName,
  sessionCookieOptions,
} from "../cookie.js";
import { pinHash, validatePin } from "../pin-rules.js";
import {
  SESSION_UNAVAILABLE_MESSAGE,
  createSession,
  landingPathFor,
  readSession,
} from "../session.js";
// The PIN attempt sequence lives in one shared implementation (login and the
// dashboard reason route both run it verbatim).
import { PIN_BUSY_MESSAGE, counterFilter, verifyPinAttempt } from "../pin-verify.js";
import { createDb } from "../db.js";
import { normalizeEndpoint } from "../push/endpoint.js";
import { isActiveApprover } from "../leave-approvers.js";
import { checkRateLimit, clientIp, ipRateLimitKey } from "../rate-limit.js";

const auth = new Hono();

// Schema table names kept in one place.
const SESSIONS_TABLE = "auth_sessions";
const CREDENTIALS_TABLE = "employee_credentials";
const RESET_CODES_TABLE = "pin_reset_codes";
const AUDIT_TABLE = "audit_logs";
const PUSH_SUBSCRIPTIONS_TABLE = "push_subscriptions";
const EMPLOYEES_TABLE = "employees";

// Per-IP ceiling on the unauthenticated credential routes, on top of the
// per-account lock. It runs before any HMAC or database work, so a flood is
// turned away cheaply.
const CREDENTIAL_RATE_LIMIT_BINDING = "RL_SUBMIT_IP";

async function credentialRateLimited(c, scope) {
  const result = await checkRateLimit(
    c.env,
    CREDENTIAL_RATE_LIMIT_BINDING,
    ipRateLimitKey(scope, clientIp(c.req.raw))
  );
  if (result.ok) return null;
  return c.json({ ok: false, message: result.message }, result.status);
}

const RESET_CODE_MAX_ATTEMPTS = 5;

const LOGIN_ROLES = {
  employee: "employee",
  hr: "hr",
  controller: "meeting_controller",
  system: "system_admin",
};

const INVALID_MESSAGE = "ข้อมูลไม่ถูกต้อง";
const LOGIN_INVALID_MESSAGE = "เลขบัตรประชาชนหรือ PIN ไม่ถูกต้อง";
const LOCKED_MESSAGE = "บัญชีถูกล็อกชั่วคราว";
const CONNECTION_MESSAGE = "ไม่สามารถเชื่อมต่อได้ กรุณาลองใหม่";
const UNAUTHENTICATED_MESSAGE = "ไม่ได้เข้าสู่ระบบ";
const LOGOUT_FAILED_MESSAGE = "ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง";
const SET_PIN_INVALID_MESSAGE = "เลขบัตรประชาชนหรือรหัสจาก HR ไม่ถูกต้อง";
const PIN_CONFIRM_MESSAGE = "PIN ทั้งสองช่องไม่ตรงกัน";
const SET_PIN_FAILED_MESSAGE = "ไม่สามารถตั้ง PIN ได้ กรุณาลองใหม่";
const CHANGE_PIN_FORBIDDEN_MESSAGE = "เฉพาะผู้ดูแลระบบเท่านั้นที่เปลี่ยน PIN ได้";
const CHANGE_PIN_PATH = "/change-pin";

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Strict body check: same keys, no extras, every value a string. */
function hasExactStringKeys(value, keys) {
  if (!isPlainObject(value)) return false;
  if (Object.keys(value).length !== keys.length) return false;
  return keys.every(
    (key) => Object.prototype.hasOwnProperty.call(value, key) && typeof value[key] === "string"
  );
}

async function readJson(c) {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

/**
 * Cookie secure flag. COOKIE_SECURE=false is only for local .dev.vars testing;
 * never set it in Cloudflare. Any value other than the exact string "false"
 * (including missing) means Secure.
 */
function secureCookie(env) {
  return env.COOKIE_SECURE !== "false";
}

function clearSessionCookie(env) {
  // Same Path, SameSite and Secure as the cookie was set with, Max-Age=0 and an
  // expiry in the past.
  const options = {
    ...sessionCookieOptions({ secure: secureCookie(env) }),
    maxAge: 0,
    expires: new Date(0),
  };
  return serializeCookie(sessionCookieName, "", options);
}

function setSessionCookie(c, env, token) {
  c.header(
    "Set-Cookie",
    serializeCookie(sessionCookieName, token, sessionCookieOptions({ secure: secureCookie(env) }))
  );
}

/** Logs only the error name and code, never a message or a body. */
function logFailure(scope, error) {
  console.error(scope, { name: error && error.name, code: error && error.code });
}

/** Turns a { error: { code } } db result into a throw, so the route answers 500. */
function ensureOk(result) {
  if (result && result.error) {
    const error = new Error("database write failed");
    error.code = result.error.code;
    throw error;
  }
  return result;
}

function failedAttempts(value) {
  const attempts = Number(value);
  return Number.isFinite(attempts) ? attempts : 0;
}

auth.post("/login", async (c) => {
  try {
    const body = await readJson(c);
    const hasLoginBody =
      hasExactStringKeys(body, ["loginType", "nationalId", "pin"]) ||
      hasExactStringKeys(body, ["loginType", "nationalId", "pin", "endpoint"]);
    if (!hasLoginBody) {
      return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
    }
    if (!Object.prototype.hasOwnProperty.call(LOGIN_ROLES, body.loginType)) {
      return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
    }

    const normalized = normalizeNationalId(body.nationalId);
    if (!/^\d{13}$/.test(normalized) || !/^\d{6}$/.test(body.pin)) {
      return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
    }

    const limited = await credentialRateLimited(c, "login");
    if (limited) return limited;

    const env = c.env;
    const role = LOGIN_ROLES[body.loginType];
    const db = createDb(env);
    const now = new Date();
    const nowIso = now.toISOString();

    const nationalHash = await nationalIdHash(
      normalized,
      getRequiredEnv(env, "NATIONAL_ID_PEPPER")
    );
    const credential = await db.select(CREDENTIALS_TABLE, {
      columns: "*",
      filters: [["national_id_hash", "eq", nationalHash]],
      single: true,
    });

    const employee = credential
      ? await db.select("employees", {
          columns: "id,full_name,employee_code,is_active",
          filters: [["id", "eq", credential.employee_id]],
          single: true,
        })
      : null;

    if (
      !credential ||
      !employee ||
      employee.is_active !== true ||
      credential.pin_hash === null ||
      credential.pin_hash === undefined
    ) {
      return c.json({ ok: false, message: LOGIN_INVALID_MESSAGE }, 401);
    }

    // The attempt sequence (lock window, HMAC compare with the pepper, role
    // check only on a PIN match, counter rule 5 / 15 minutes) is shared with
    // the dashboard reason route; see src/pin-verify.js.
    const verification = await verifyPinAttempt(env, db, now, {
      pin: body.pin,
      credential,
      employee,
      role,
    });
    if (!verification.ok) {
      const payload = { ok: false, message: verification.message };
      if (verification.lockedUntil) payload.lockedUntil = verification.lockedUntil;
      return c.json(payload, verification.status);
    }

    const token = await createSession(env, employee.id, role);

    // This browser's endpoint, when the login page could read it. The session
    // owner takes the row over and any signed-out mark is cleared, so a shared
    // device never keeps receiving the previous employee's notifications.
    const endpoint = typeof body.endpoint === "string" ? normalizeEndpoint(body.endpoint) : null;
    if (endpoint) {
      try {
        const moved = await db.update(
          PUSH_SUBSCRIPTIONS_TABLE,
          {
            employee_id: employee.id,
            is_active: true,
            signed_out: false,
            signed_out_at: null,
            last_seen_at: nowIso,
          },
          [["endpoint", "eq", endpoint]]
        );
        if (moved.error) {
          logFailure("auth login push reassignment failed", {
            name: "push_reassignment",
            code: moved.error.code,
          });
        }
      } catch (error) {
        logFailure("auth login push reassignment failed", error);
      }
    }

    // An initial PIN issued by HR is a one-time way in: the session may only
    // change it, so that page is the landing path.
    const mustChangePin = credential.must_change_pin === true;

    let redirectTo;
    if (mustChangePin) {
      redirectTo = CHANGE_PIN_PATH;
    } else if (role === "employee") {
      const pending = await db.select("leave_requests", {
        columns: "id",
        filters: [
          ["approver_id", "eq", employee.id],
          ["status", "eq", "pending"],
        ],
        single: true,
      });
      redirectTo = "/pending?to=" + encodeURIComponent(landingPathFor(role, pending !== null));
    } else {
      redirectTo = landingPathFor(role, false);
    }

    setSessionCookie(c, env, token);
    return c.json({ ok: true, redirectTo, mustChangePin }, 200);
  } catch (error) {
    logFailure("auth login failed", error);
    return c.json({ ok: false, message: CONNECTION_MESSAGE }, 500);
  }
});

auth.get("/me", async (c) => {
  try {
    const token = parseCookies(c.req.header("Cookie"))[sessionCookieName];
    const session = await readSession(c.env, token);
    if (!session.ok) {
      // A read that never completed is not a sign-out: 503 keeps the client from
      // clearing its cache and telling a signed-in employee to log in again.
      const unavailable = session.unavailable === true;
      return c.json(
        { ok: false, message: unavailable ? SESSION_UNAVAILABLE_MESSAGE : UNAUTHENTICATED_MESSAGE },
        unavailable ? 503 : 401
      );
    }
    // The PIN flag comes with the session read; no second request is needed.
    const mustChangePin = session.mustChangePin === true;

    // Only this page needs the approval queue, so the cost stays here instead of
    // on every API call.
    let redirectTo = mustChangePin ? CHANGE_PIN_PATH : session.redirectTo;
    if (!mustChangePin && session.role === "employee") {
      try {
        const pending = await createDb(c.env).select("leave_requests", {
          columns: "id",
          filters: [
            ["approver_id", "eq", session.employeeId],
            ["status", "eq", "pending"],
          ],
          single: true,
        });
        redirectTo = "/pending?to=" + encodeURIComponent(landingPathFor("employee", pending !== null));
      } catch {
        // The menu still works; the approvals page refuses on its own.
        redirectTo = session.redirectTo;
      }
    }

    // Read-only signal for the leave menu: an active approver keeps the
    // approvals entry even with an empty queue. A read error answers false, so
    // the menu stays hidden; /api/leave/approvals still refuses on its own.
    let isApprover = false;
    try {
      isApprover = await isActiveApprover(createDb(c.env), session.employeeId);
    } catch {
      isApprover = false;
    }

    return c.json(
      {
        ok: true,
        role: session.role,
        // The session only resolves when the employee row exists and is active,
        // so this flag comes from the read that already happened.
        hasEmployee: true,
        redirectTo,
        mustChangePin,
        isApprover,
      },
      200
    );
  } catch (error) {
    logFailure("auth me failed", error);
    return c.json({ ok: false, message: CONNECTION_MESSAGE }, 500);
  }
});

auth.post("/logout", async (c) => {
  const env = c.env;
  c.header("Cache-Control", "no-store");
  // "executionContexts" is deliberately not sent: it destroys the running page
  // and would cut off the navigation that follows the response. The storage
  // directive unregisters service workers, so the kept-push response leaves it
  // out and the client clears its own storage instead.

  try {
    // The client may name this browser's push endpoint. It is optional and is
    // only ever used with the session's own employee id, never logged.
    const body = await readJson(c);
    const endpoint =
      typeof body?.endpoint === "string" ? normalizeEndpoint(body.endpoint) : null;

    const token = parseCookies(c.req.header("Cookie"))[sessionCookieName];
    const nowIso = new Date().toISOString();

    if (token) {
      const db = createDb(env);
      const tokenHash = await sha256Hex(token);
      const session = await db.select(SESSIONS_TABLE, {
        columns: "id,employee_id",
        filters: [
          ["token_hash", "eq", tokenHash],
          ["revoked_at", "is", null],
        ],
        single: true,
      });

      if (session) {
        ensureOk(
          await db.update(
            SESSIONS_TABLE,
            { revoked_at: nowIso },
            [
              ["token_hash", "eq", tokenHash],
              ["revoked_at", "is", null],
            ]
          )
        );

        try {
          await db.insert(AUDIT_TABLE, {
            actor_id: session.employee_id,
            action: "logout",
            entity: "auth_session",
            entity_id: session.id,
            detail: null,
          });
        } catch {
          // Audit failures never block logout.
        }

        // An active approver with notifications enabled keeps this browser's
        // row as signed out, so the generic pending-count push can still reach
        // them. Every other logout removes the row. The account preference is
        // never changed here.
        if (endpoint) {
          let keepPushSubscription = false;
          try {
            if (await isActiveApprover(db, session.employee_id)) {
              const preference = await db.select(EMPLOYEES_TABLE, {
                columns: "notifications_enabled",
                filters: [["id", "eq", session.employee_id]],
                single: true,
              });
              const optedIn = preference?.notifications_enabled === true;

              if (optedIn) {
                const marked = await db.update(
                  PUSH_SUBSCRIPTIONS_TABLE,
                  { signed_out: true, signed_out_at: nowIso, last_seen_at: nowIso },
                  [
                    ["endpoint", "eq", endpoint],
                    ["employee_id", "eq", session.employee_id],
                  ],
                  { returning: true, columns: "id" }
                );
                if (marked.error) {
                  logFailure("auth logout push mark failed", {
                    name: "push_mark",
                    code: marked.error.code,
                  });
                } else {
                  keepPushSubscription =
                    Array.isArray(marked.data) && marked.data.length > 0;
                }
              }
            }
          } catch (error) {
            logFailure("auth logout push preference failed", error);
          }

          if (!keepPushSubscription) {
            const removed = await db.remove(PUSH_SUBSCRIPTIONS_TABLE, [
              ["endpoint", "eq", endpoint],
              ["employee_id", "eq", session.employee_id],
            ]);
            if (removed.error) {
              logFailure("auth logout push cleanup failed", {
                name: "push_cleanup",
                code: removed.error.code,
              });
            }
          }

          c.set("keepPushSubscription", keepPushSubscription);
        }
      }
    }

    c.header("Set-Cookie", clearSessionCookie(env));
    const keepPushSubscription = c.get("keepPushSubscription") === true;
    c.header(
      "Clear-Site-Data",
      keepPushSubscription ? '"cache", "cookies"' : '"cache", "cookies", "storage"'
    );
    // Only the kept case needs the extra field; false stays the old response.
    return c.json(
      keepPushSubscription
        ? { ok: true, keepPushSubscription: true }
        : { ok: true },
      200
    );
  } catch (error) {
    logFailure("auth logout failed", error);
    c.header("Clear-Site-Data", '"cache", "cookies", "storage"');
    c.header("Set-Cookie", clearSessionCookie(env));
    return c.json({ ok: false, message: LOGOUT_FAILED_MESSAGE }, 500);
  }
});

// Replaces a HR-issued PIN with one the employee chose. No old PIN is asked for
// because the HR-issued one may never have reached the employee. Only a session
// that still has must_change_pin set may use this path.
auth.post("/change-pin", async (c) => {
  try {
    const token = parseCookies(c.req.header("Cookie"))[sessionCookieName];
    const session = await readSession(c.env, token);
    if (!session.ok) {
      // The same rule as /me: a read that never completed is a retry, not a
      // sign-out, so the change-PIN page keeps the user instead of bouncing them.
      const unavailable = session.unavailable === true;
      return c.json(
        { ok: false, message: unavailable ? SESSION_UNAVAILABLE_MESSAGE : UNAUTHENTICATED_MESSAGE },
        unavailable ? 503 : 401
      );
    }

    const body = await readJson(c);
    if (!hasExactStringKeys(body, ["pin", "pinConfirm"])) {
      return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
    }

    const validation = validatePin(body.pin);
    if (!validation.ok) {
      return c.json({ ok: false, message: validation.message }, 400);
    }
    if (body.pinConfirm !== body.pin) {
      return c.json({ ok: false, message: PIN_CONFIRM_MESSAGE }, 400);
    }

    const db = createDb(c.env);
    const credential = await db.select(CREDENTIALS_TABLE, {
      columns: "employee_id,must_change_pin",
      filters: [["employee_id", "eq", session.employeeId]],
      single: true,
    });
    if (!credential) {
      return c.json({ ok: false, message: UNAUTHENTICATED_MESSAGE }, 401);
    }
    // Only the system admin may change a PIN voluntarily. A non-admin session
    // is allowed through only while the HR-issued initial PIN is still unused,
    // because that one-time setup is the only way such an account can get in.
    if (session.role !== "system_admin" && credential.must_change_pin !== true) {
      return c.json({ ok: false, message: CHANGE_PIN_FORBIDDEN_MESSAGE }, 403);
    }

    const nowIso = new Date().toISOString();
    const newPinHash = await pinHash(
      getRequiredEnv(c.env, "PIN_PEPPER"),
      session.employeeId,
      body.pin
    );

    ensureOk(
      await db.update(
        CREDENTIALS_TABLE,
        {
          pin_hash: newPinHash,
          pin_set_at: nowIso,
          must_change_pin: false,
          failed_attempts: 0,
          locked_until: null,
          updated_at: nowIso,
        },
        [["employee_id", "eq", session.employeeId]]
      )
    );

    ensureOk(
      await db.insert(AUDIT_TABLE, {
        actor_id: session.employeeId,
        action: "pin_changed",
        entity: "employee",
        entity_id: session.employeeId,
        detail: null,
      })
    );

    // Read the session again so the client lands on the real home path now that
    // the gate above no longer applies to it.
    const refreshed = await readSession(c.env, token);
    return c.json(
      {
        ok: true,
        mustChangePin: false,
        redirectTo: refreshed.ok ? refreshed.redirectTo : "/login",
      },
      200
    );
  } catch (error) {
    logFailure("auth change-pin failed", error);
    return c.json({ ok: false, message: SET_PIN_FAILED_MESSAGE }, 500);
  }
});

auth.post("/set-pin", async (c) => {
  try {
    const body = await readJson(c);
    if (!hasExactStringKeys(body, ["nationalId", "code", "pin", "pinConfirm"])) {
      return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
    }

    const normalized = normalizeNationalId(body.nationalId);
    if (!/^\d{13}$/.test(normalized) || !/^\d{8}$/.test(body.code)) {
      return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
    }

    const limited = await credentialRateLimited(c, "set-pin");
    if (limited) return limited;

    const validation = validatePin(body.pin);
    if (!validation.ok) {
      return c.json({ ok: false, message: validation.message }, 400);
    }
    if (body.pinConfirm !== body.pin) {
      return c.json({ ok: false, message: PIN_CONFIRM_MESSAGE }, 400);
    }

    const env = c.env;
    const db = createDb(env);
    const now = new Date();
    const nowIso = now.toISOString();

    const nationalHash = await nationalIdHash(
      normalized,
      getRequiredEnv(env, "NATIONAL_ID_PEPPER")
    );
    const credential = await db.select(CREDENTIALS_TABLE, {
      columns: "*",
      filters: [["national_id_hash", "eq", nationalHash]],
      single: true,
    });

    const employee = credential
      ? await db.select("employees", {
          columns: "id,is_active",
          filters: [["id", "eq", credential.employee_id]],
          single: true,
        })
      : null;

    if (!credential || !employee || employee.is_active !== true) {
      return c.json({ ok: false, message: SET_PIN_INVALID_MESSAGE }, 401);
    }

    const resetCode = await db.select(RESET_CODES_TABLE, {
      columns: "*",
      filters: [
        ["employee_id", "eq", employee.id],
        ["used_at", "is", null],
        ["expires_at", "gt", nowIso],
        ["attempts", "lt", RESET_CODE_MAX_ATTEMPTS],
      ],
      order: "created_at.desc",
      single: true,
    });
    if (!resetCode) {
      return c.json({ ok: false, message: SET_PIN_INVALID_MESSAGE }, 401);
    }

    // The attempt is claimed before the code is compared, on the count that was
    // read: parallel guesses cannot all read the same count and each be judged
    // (see src/pin-verify.js). The fifth attempt burns the code up front; a
    // right fifth code still goes through below.
    const attempts = failedAttempts(resetCode.attempts) + 1;
    const claimPatch = { attempts };
    if (attempts >= RESET_CODE_MAX_ATTEMPTS) claimPatch.used_at = nowIso;
    const claimed = ensureOk(
      await db.update(
        RESET_CODES_TABLE,
        claimPatch,
        [
          ["id", "eq", resetCode.id],
          ["used_at", "is", null],
          counterFilter("attempts", resetCode.attempts),
        ],
        { returning: true, columns: "id" }
      )
    );
    if (!Array.isArray(claimed.data) || claimed.data.length === 0) {
      return c.json({ ok: false, message: PIN_BUSY_MESSAGE }, 429);
    }

    const expected = await hmacSha256Hex(
      getRequiredEnv(env, "PIN_RESET_SECRET"),
      `${employee.id}:${body.code}`
    );

    if (!timingSafeEqualHex(expected, resetCode.code_hash)) {
      return c.json({ ok: false, message: SET_PIN_INVALID_MESSAGE }, 401);
    }

    const newPinHash = await pinHash(
      getRequiredEnv(env, "PIN_PEPPER"),
      employee.id,
      body.pin
    );

    ensureOk(
      await db.update(
        CREDENTIALS_TABLE,
        {
          pin_hash: newPinHash,
          pin_set_at: nowIso,
          // The employee chose this PIN themselves, so any HR-issued PIN no
          // longer needs replacing (see worker/sql/employee-credentials-must-change-pin.sql).
          must_change_pin: false,
          failed_attempts: 0,
          locked_until: null,
          updated_at: nowIso,
        },
        [["employee_id", "eq", employee.id]]
      )
    );

    ensureOk(
      await db.update(RESET_CODES_TABLE, { used_at: nowIso }, [
        ["id", "eq", resetCode.id],
      ])
    );

    ensureOk(
      await db.update(
        SESSIONS_TABLE,
        { revoked_at: nowIso },
        [
          ["employee_id", "eq", employee.id],
          ["revoked_at", "is", null],
        ]
      )
    );

    ensureOk(
      await db.insert(AUDIT_TABLE, {
        actor_id: employee.id,
        action: "pin_set",
        entity: "employee",
        entity_id: employee.id,
        detail: null,
      })
    );

    return c.json({ ok: true }, 200);
  } catch (error) {
    logFailure("auth set-pin failed", error);
    return c.json({ ok: false, message: SET_PIN_FAILED_MESSAGE }, 500);
  }
});

export default auth;
