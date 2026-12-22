// Pre-payment account safety check: before escrowing funds to a worker,
// read their Stellar account from Horizon and flag risky configurations.
// Pure function over the Horizon account object so it is unit-testable.

export function assessAccount(acct) {
  const warnings = [];
  const info = [];

  const master = acct.signers?.find((s) => s.key === acct.account_id);
  if (master && master.weight > 0 && (acct.signers?.length ?? 0) === 1)
    info.push("single-signer account (master key only)");
  if ((acct.signers?.length ?? 0) > 1)
    info.push(`${acct.signers.length} signers, thresholds ${acct.thresholds?.low_threshold}/${acct.thresholds?.med_threshold}/${acct.thresholds?.high_threshold}`);

  const flags = acct.flags ?? {};
  if (flags.auth_clawback_enabled) warnings.push("clawback enabled on issued assets");
  if (flags.auth_required) info.push("auth_required: trustlines need issuer approval");
  if (flags.auth_revocable) info.push("auth_revocable: issuer can freeze trustlines");

  const trustlines = (acct.balances ?? []).filter((b) => b.asset_type !== "native");
  if (trustlines.length > 20)
    warnings.push(`${trustlines.length} trustlines — unusually many, possible airdrop/spam exposure`);
  const noLimit = trustlines.filter((b) => b.limit === "922337203685.4775807");
  if (noLimit.length > 0)
    info.push(`${noLimit.length} trustline(s) with unlimited limit`);

  const native = (acct.balances ?? []).find((b) => b.asset_type === "native");
  const balance = native ? Number(native.balance) : 0;
  const reserve = (2 + (acct.subentry_count ?? 0)) * 0.5;
  if (balance <= reserve + 0.1)
    warnings.push(`balance ${balance} XLM barely above reserve ${reserve} XLM — account may be unable to pay fees`);
  info.push(`balance ${balance} XLM, reserve locked ~${reserve} XLM, subentries ${acct.subentry_count ?? 0}`);

  if (acct.data_attr && Object.keys(acct.data_attr).length > 0)
    info.push(`data entries: ${Object.keys(acct.data_attr).join(", ")}`);

  return {
    account: acct.account_id,
    verdict: warnings.length === 0 ? "ok" : "review",
    warnings,
    info,
  };
}
