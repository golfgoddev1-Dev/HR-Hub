// One shared subrequest budget for a single Worker invocation.
//
// Workers Free allows 50 outside requests (subrequests) per invocation. A
// scheduled run that spends them all gets a failed fetch and stops part-way, so
// the daily maintenance takes a budget and calls `spend()` before every request
// it is about to make. Taking the budget before the call (not after) keeps two
// jobs that run in the same invocation from together spending one too many.
//
// Work that is left when the budget runs out is not an error: it stays eligible
// for the next run.

export const SUBREQUEST_BUDGET = 48;

export function createBudget(left = SUBREQUEST_BUDGET) {
  return { left };
}

/** True when the budget (if any) can pay for `cost` subrequests. */
export function has(budget, cost = 1) {
  if (!budget) return true;
  return Number.isFinite(budget.left) && budget.left >= cost;
}

/** Takes `cost` from the budget; false when it cannot pay. `null` is unlimited. */
export function spend(budget, cost = 1) {
  if (!budget) return true;
  if (has(budget, cost) === false) return false;
  budget.left -= cost;
  return true;
}
