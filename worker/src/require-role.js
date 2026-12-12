// Role guard. Routes come in a later step.

import { parseCookies, sessionCookieName } from "./cookie.js";
import { SESSION_UNAVAILABLE_MESSAGE, readSession } from "./session.js";

const MESSAGE_UNAUTHENTICATED = "ไม่ได้เข้าสู่ระบบ";
const MESSAGE_FORBIDDEN = "ไม่มีสิทธิ์เข้าถึงส่วนนี้";
const MESSAGE_PIN_CHANGE_REQUIRED = "ต้องเปลี่ยน PIN ก่อนใช้งานระบบ";

/**
 * Reads the session cookie and checks the session role.
 * Returns 401 when there is no valid session, 403 when the role is not allowed,
 * otherwise { ok: true, session }.
 *
 * The PIN flag rides along with the session read, so the guard adds no request
 * of its own. A database read that fails leaves no session at all: it answers
 * 503 ("try again"), never a session, so a caller with an unchanged PIN cannot
 * slip through during a hiccup and is not told that they are signed out.
 */
export async function requireRole(env, request, roles) {
  const cookies = parseCookies(request.headers.get("Cookie"));
  const session = await readSession(env, cookies[sessionCookieName]);

  if (!session.ok) {
    // The check never ran, so nothing is granted: a database hiccup is a retry,
    // not a sign-out.
    return session.unavailable === true
      ? { status: 503, message: SESSION_UNAVAILABLE_MESSAGE }
      : { status: 401, message: MESSAGE_UNAUTHENTICATED };
  }

  const allowedRoles = Array.isArray(roles) ? roles : [];
  if (!allowedRoles.includes(session.role)) {
    return { status: 403, message: MESSAGE_FORBIDDEN };
  }

  // The role matches, so this is a real caller: a HR-issued PIN that has not been
  // replaced blocks every route that runs through this guard. /api/auth/* has
  // its own rules, and registration is public.
  if (session.mustChangePin === true) {
    return { status: 403, message: MESSAGE_PIN_CHANGE_REQUIRED };
  }

  return { ok: true, session };
}
