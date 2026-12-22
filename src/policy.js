// Policy guardrails for agent task payments.
// An AI agent (or its operator) defines a policy once; every escrow the
// agent tries to fund is checked against it before any transaction is built.
// This is the "spending cage": caps, allowlists and expiry bounds that a
// prompt-injected or runaway agent cannot talk its way past, because the
// check runs in code, not in the prompt.

export const DEFAULT_POLICY = {
  // Assets the agent may escrow. "XLM" = native. Others: "CODE:ISSUER".
  allowedAssets: ["XLM"],
  // Hard cap for a single task, in asset units.
  maxPerTask: 50,
  // Rolling 24h cap across all tasks, in asset units.
  maxPerDay: 200,
  // Worker addresses the agent may pay. Empty = any (not recommended).
  allowedWorkers: [],
  // Escrow must expire (refund path opens) within this window.
  minExpiryHours: 1,
  maxExpiryHours: 24 * 14,
  // Require a delivery-spec hash so "what was bought" is anchored on-chain.
  requireSpecHash: true,
};

export function validatePolicy(policy) {
  const errors = [];
  if (!Array.isArray(policy.allowedAssets) || policy.allowedAssets.length === 0)
    errors.push("allowedAssets must be a non-empty array");
  if (!(policy.maxPerTask > 0)) errors.push("maxPerTask must be > 0");
  if (!(policy.maxPerDay >= policy.maxPerTask))
    errors.push("maxPerDay must be >= maxPerTask");
  if (!(policy.minExpiryHours > 0)) errors.push("minExpiryHours must be > 0");
  if (!(policy.maxExpiryHours >= policy.minExpiryHours))
    errors.push("maxExpiryHours must be >= minExpiryHours");
  return errors;
}

/**
 * Check one proposed escrow against the policy.
 * @param {object} policy
 * @param {object} task {worker, asset, amount, expiryHours, specHash}
 * @param {Array} history past escrows [{amount, asset, createdAt}] for daily cap
 * @param {number} now epoch ms
 * @returns {{ok:boolean, violations:string[], warnings:string[]}}
 */
export function checkTask(policy, task, history = [], now = Date.now()) {
  const violations = [];
  const warnings = [];

  if (!policy.allowedAssets.includes(task.asset))
    violations.push(`asset ${task.asset} not in allowlist [${policy.allowedAssets}]`);

  if (!(task.amount > 0)) violations.push("amount must be > 0");
  if (task.amount > policy.maxPerTask)
    violations.push(`amount ${task.amount} exceeds per-task cap ${policy.maxPerTask}`);

  const dayAgo = now - 24 * 3600 * 1000;
  const spentToday = history
    .filter((h) => h.asset === task.asset && h.createdAt >= dayAgo)
    .reduce((sum, h) => sum + h.amount, 0);
  if (spentToday + task.amount > policy.maxPerDay)
    violations.push(
      `daily cap exceeded: ${spentToday} already escrowed in 24h + ${task.amount} > ${policy.maxPerDay}`,
    );

  if (policy.allowedWorkers.length > 0 && !policy.allowedWorkers.includes(task.worker))
    violations.push(`worker ${task.worker} not in allowlist`);
  if (policy.allowedWorkers.length === 0)
    warnings.push("worker allowlist is empty: agent may pay any address");

  if (task.expiryHours < policy.minExpiryHours)
    violations.push(`expiry ${task.expiryHours}h below minimum ${policy.minExpiryHours}h`);
  if (task.expiryHours > policy.maxExpiryHours)
    violations.push(`expiry ${task.expiryHours}h above maximum ${policy.maxExpiryHours}h`);

  if (policy.requireSpecHash && !/^[0-9a-f]{64}$/i.test(task.specHash ?? ""))
    violations.push("specHash must be a sha256 hex digest of the task specification");

  return { ok: violations.length === 0, violations, warnings };
}
