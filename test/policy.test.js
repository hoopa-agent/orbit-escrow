import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_POLICY, checkTask, validatePolicy } from "../src/policy.js";

const hash = "a".repeat(64);
const base = { worker: "GWORKER", asset: "XLM", amount: 10, expiryHours: 48, specHash: hash };

test("default policy is valid", () => {
  assert.deepEqual(validatePolicy(DEFAULT_POLICY), []);
});

test("in-policy task passes", () => {
  const r = checkTask(DEFAULT_POLICY, base);
  assert.equal(r.ok, true, r.violations.join("; "));
});

test("per-task cap blocks runaway agent", () => {
  const r = checkTask(DEFAULT_POLICY, { ...base, amount: 5000 });
  assert.equal(r.ok, false);
  assert.match(r.violations.join(" "), /per-task cap/);
});

test("daily cap counts history", () => {
  const history = [{ asset: "XLM", amount: 195, createdAt: Date.now() - 3600e3 }];
  const r = checkTask(DEFAULT_POLICY, base, history);
  assert.equal(r.ok, false);
  assert.match(r.violations.join(" "), /daily cap/);
});

test("old history does not count toward daily cap", () => {
  const history = [{ asset: "XLM", amount: 195, createdAt: Date.now() - 25 * 3600e3 }];
  assert.equal(checkTask(DEFAULT_POLICY, base, history).ok, true);
});

test("worker allowlist enforced when set", () => {
  const policy = { ...DEFAULT_POLICY, allowedWorkers: ["GALLOWED"] };
  assert.equal(checkTask(policy, base).ok, false);
  assert.equal(checkTask(policy, { ...base, worker: "GALLOWED" }).ok, true);
});

test("asset allowlist enforced", () => {
  assert.equal(checkTask(DEFAULT_POLICY, { ...base, asset: "DOGE" }).ok, false);
});

test("expiry bounds enforced", () => {
  assert.equal(checkTask(DEFAULT_POLICY, { ...base, expiryHours: 0.1 }).ok, false);
  assert.equal(checkTask(DEFAULT_POLICY, { ...base, expiryHours: 24 * 30 }).ok, false);
});

test("spec hash required", () => {
  assert.equal(checkTask(DEFAULT_POLICY, { ...base, specHash: "todo" }).ok, false);
});
