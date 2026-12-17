// Timeouts for outbound API calls. A hanging upstream must fail the request
// instead of holding the Worker until the platform kills it.

export const DB_TIMEOUT_MS = 10_000;
export const STORAGE_DELETE_TIMEOUT_MS = 10_000;
export const STORAGE_SIGN_TIMEOUT_MS = 10_000;
export const STORAGE_TRANSFER_TIMEOUT_MS = 15_000;
export const PUSH_SEND_TIMEOUT_MS = 10_000;
export const RATE_LIMIT_TIMEOUT_MS = 2_000;

/** Abort signal that fires after `ms` milliseconds. */
export function timeoutSignal(ms) {
  return AbortSignal.timeout(ms);
}
