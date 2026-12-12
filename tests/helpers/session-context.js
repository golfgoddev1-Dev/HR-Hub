// Root route tests run the real Worker handlers, so their fakes must answer the
// session read the way PostgREST does: one row with the employee, the PIN flag
// and the admin rows embedded (SESSION_CONTEXT_SELECT). A bare session row makes
// readSession see no employee, revoke the session and answer 401.
//
// The embed shape lives in the worker's own test helper, so it is imported here
// instead of copied: only the role-to-flags mapping is root-specific.
import { sessionContext } from '../../worker/tests/helpers/session-context.js'

/**
 * A session row the way PostgREST returns it. The embedded admin rows follow the
 * login role, which is what the guard checks against.
 */
export function sessionWithContext(row) {
  const role = row.login_role
  return sessionContext(row, {
    hr: role === 'hr',
    meeting: role === 'meeting_controller',
    system: role === 'system_admin',
  })
}
