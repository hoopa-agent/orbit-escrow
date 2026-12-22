import { test } from "node:test";
import assert from "node:assert/strict";
import { assessAccount } from "../src/precheck.js";

const base = {
  account_id: "GWORKER",
  signers: [{ key: "GWORKER", weight: 1 }],
  thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
  flags: {},
  balances: [{ asset_type: "native", balance: "100.0000000" }],
  subentry_count: 0,
  data_attr: {},
};

test("healthy account passes", () => {
  const r = assessAccount(base);
  assert.equal(r.verdict, "ok");
  assert.deepEqual(r.warnings, []);
});

test("clawback flagged", () => {
  const r = assessAccount({ ...base, flags: { auth_clawback_enabled: true } });
  assert.equal(r.verdict, "review");
  assert.match(r.warnings.join(" "), /clawback/);
});

test("near-reserve balance flagged", () => {
  const r = assessAccount({
    ...base,
    balances: [{ asset_type: "native", balance: "1.0500000" }],
  });
  assert.match(r.warnings.join(" "), /reserve/);
});

test("many trustlines flagged", () => {
  const balances = [
    { asset_type: "native", balance: "100" },
    ...Array.from({ length: 25 }, (_, i) => ({
      asset_type: "credit_alphanum4", asset_code: `T${i}`, limit: "1000",
    })),
  ];
  const r = assessAccount({ ...base, balances, subentry_count: 25 });
  assert.match(r.warnings.join(" "), /trustlines/);
});
