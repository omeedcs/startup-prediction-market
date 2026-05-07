/**
 * Logarithmic Market Scoring Rule (LMSR) for binary YES/NO markets.
 *
 * State is two share counts (qYes, qNo) and a liquidity parameter b.
 * Cost function: C(qy, qn) = b * ln(exp(qy/b) + exp(qn/b))
 * Price of YES:  pYes = exp(qy/b) / (exp(qy/b) + exp(qn/b))
 *
 * Buying delta YES shares moves state from (qy, qn) to (qy+delta, qn).
 * The cost the buyer pays is C(after) - C(before).
 *
 * Selling is just buying a negative quantity. We require the seller to
 * own at least that many shares; check this at the call site, not here.
 *
 * Numerically: implement cost via log-sum-exp to avoid overflow when
 * qy/b is large.
 */

export const DEFAULT_B = 100;

function logSumExp(a: number, b: number): number {
  const m = Math.max(a, b);
  if (m === -Infinity) return -Infinity;
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
}

export function cost(qYes: number, qNo: number, b: number): number {
  return b * logSumExp(qYes / b, qNo / b);
}

export function priceYes(qYes: number, qNo: number, b: number): number {
  const a = qYes / b;
  const c = qNo / b;
  const m = Math.max(a, c);
  const ea = Math.exp(a - m);
  const ec = Math.exp(c - m);
  return ea / (ea + ec);
}

export function priceNo(qYes: number, qNo: number, b: number): number {
  return 1 - priceYes(qYes, qNo, b);
}

/**
 * Price the trade and return the play-money cost for `shares` YES shares.
 * Negative `shares` is selling. Cost is positive when buying, negative
 * (cash returned) when selling.
 */
export function quoteYes(qYes: number, qNo: number, b: number, shares: number) {
  const before = cost(qYes, qNo, b);
  const after = cost(qYes + shares, qNo, b);
  return {
    cost: after - before,
    priceYesBefore: priceYes(qYes, qNo, b),
    priceYesAfter: priceYes(qYes + shares, qNo, b),
    qYesAfter: qYes + shares,
    qNoAfter: qNo,
  };
}

export function quoteNo(qYes: number, qNo: number, b: number, shares: number) {
  const before = cost(qYes, qNo, b);
  const after = cost(qYes, qNo + shares, b);
  return {
    cost: after - before,
    priceYesBefore: priceYes(qYes, qNo, b),
    priceYesAfter: priceYes(qYes, qNo + shares, b),
    qYesAfter: qYes,
    qNoAfter: qNo + shares,
  };
}

/**
 * Inverse: how many YES shares can the user afford with `budget`?
 * Solves cost(qY + s, qN) - cost(qY, qN) = budget for s.
 *
 * Closed form: s = b * ln( (e^(budget/b) * (e^(qy/b) + e^(qn/b)) - e^(qn/b)) / 1 ) - qy
 * Cleaner form derived from the LMSR identity:
 *   s = b * ln( e^((budget + cost_before)/b) - e^(qn/b) ) - qy
 * Use log-sum-exp tricks for stability.
 */
export function maxYesSharesForBudget(qYes: number, qNo: number, b: number, budget: number) {
  if (budget <= 0) return 0;
  const before = cost(qYes, qNo, b);
  const target = before + budget;
  // We need: b * logSumExp((qy+s)/b, qn/b) = target
  // => exp((qy+s)/b) = exp(target/b) - exp(qn/b)
  // => qy + s = b * ln(exp(target/b) - exp(qn/b))
  // We compute this stably.
  const targetOverB = target / b;
  const qnOverB = qNo / b;
  const m = Math.max(targetOverB, qnOverB);
  const innerLog = m + Math.log(Math.exp(targetOverB - m) - Math.exp(qnOverB - m));
  const newQYes = b * innerLog;
  return newQYes - qYes;
}

export function maxNoSharesForBudget(qYes: number, qNo: number, b: number, budget: number) {
  return maxYesSharesForBudget(qNo, qYes, b, budget);
}
