// Orbit Escrow core: 2-of-3 multisig escrow accounts on Stellar.
//
// Why multisig instead of a Soroban contract? Stellar has native multisig:
// an escrow account whose master key weight is 0 and whose signers are
// client + worker + arbiter, threshold 2. Nobody can move the funds alone:
//   release  = client + worker   (task delivered & accepted)
//   refund   = client + arbiter  (deadline passed, no delivery)
//   dispute  = arbiter + either  (arbiter breaks the tie)
// No contract deployment, no custody by this app, every step is a public
// transaction judges/users can verify on Horizon.

import {
  Horizon,
  Keypair,
  TransactionBuilder,
  Operation,
  Asset,
  Networks,
  BASE_FEE,
  Memo,
} from "@stellar/stellar-sdk";

export const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";
export const MAINNET_HORIZON = "https://horizon.stellar.org";

export function server(network = "testnet") {
  return new Horizon.Server(network === "mainnet" ? MAINNET_HORIZON : TESTNET_HORIZON);
}
export function passphrase(network = "testnet") {
  return network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
}

export async function withRetry(fn, attempts = 5) {
  let lastError;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      if (i < attempts) await new Promise((r) => setTimeout(r, i * 1500));
    }
  }
  throw lastError;
}

/** Fund a fresh testnet account via Friendbot (testnet only, free). */
export async function friendbot(publicKey) {
  return withRetry(async () => {
    const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
    if (!res.ok) throw new Error(`friendbot failed: ${res.status}`);
    return res.json();
  });
}

export async function loadAccount(srv, publicKey) {
  return withRetry(() => srv.loadAccount(publicKey));
}

export async function xlmBalance(srv, publicKey) {
  const acct = await loadAccount(srv, publicKey);
  const native = acct.balances.find((b) => b.asset_type === "native");
  return native ? Number(native.balance) : 0;
}

async function submit(srv, tx) {
  // Manual POST with retries: some networks/proxies drop the SDK's submit
  // request; Horizon accepts the same envelope at POST /transactions.
  const xdr = tx.toEnvelope().toXDR("base64");
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(`${srv.serverURL}transactions`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ tx: xdr }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      const codes = data?.extras?.result_codes;
      // Deterministic rejection (bad seq, insufficient balance...): don't retry.
      if (codes) throw new Error(`submit failed: ${JSON.stringify(codes)}`);
      lastError = new Error(`submit HTTP ${res.status}: ${data?.title ?? ""}`);
    } catch (e) {
      if (String(e.message).startsWith("submit failed")) throw e;
      lastError = e;
    }
    await new Promise((r) => setTimeout(r, attempt * 2000));
  }
  throw new Error(`submit failed after retries: ${lastError?.message}`);
}

/**
 * Create + lock an escrow account.
 * Client funds it with amount + reserve buffer, anchors the spec hash with
 * manageData, then hands control to the 2-of-3 signer set and zeroes the
 * master key weight. The escrow master secret is returned once for the
 * record; after setup it has weight 0 and cannot move funds.
 */
export async function createEscrow({
  srv,
  network = "testnet",
  client, // Keypair
  worker, // public key string
  arbiter, // public key string
  amount, // XLM number
  specHash, // sha256 hex
  taskId,
}) {
  const escrow = Keypair.random();
  const reserveBuffer = 4.5; // base reserve + signer/data subentries + fee slack; recovered on merge
  const clientAcct = await loadAccount(srv, client.publicKey());

  const fundTx = new TransactionBuilder(clientAcct, {
    fee: BASE_FEE,
    networkPassphrase: passphrase(network),
  })
    .addOperation(
      Operation.createAccount({
        destination: escrow.publicKey(),
        startingBalance: (amount + reserveBuffer).toFixed(7),
      }),
    )
    .addMemo(Memo.text(`orbit-escrow:${taskId}`.slice(0, 28)))
    .setTimeout(120)
    .build();
  fundTx.sign(client);
  const fundResult = await submit(srv, fundTx);

  const escrowAcct = await loadAccount(srv, escrow.publicKey());
  const lockTx = new TransactionBuilder(escrowAcct, {
    fee: BASE_FEE,
    networkPassphrase: passphrase(network),
  })
    .addOperation(Operation.manageData({ name: "spec_hash", value: specHash }))
    .addOperation(Operation.manageData({ name: "task_id", value: String(taskId).slice(0, 64) }))
    .addOperation(
      Operation.setOptions({ signer: { ed25519PublicKey: client.publicKey(), weight: 1 } }),
    )
    .addOperation(
      Operation.setOptions({ signer: { ed25519PublicKey: worker, weight: 1 } }),
    )
    .addOperation(
      Operation.setOptions({ signer: { ed25519PublicKey: arbiter, weight: 1 } }),
    )
    .addOperation(
      Operation.setOptions({
        masterWeight: 0,
        lowThreshold: 2,
        medThreshold: 2,
        highThreshold: 2,
      }),
    )
    .setTimeout(120)
    .build();
  lockTx.sign(escrow);
  const lockResult = await submit(srv, lockTx);

  return {
    escrowPublicKey: escrow.publicKey(),
    fundTxHash: fundResult.hash,
    lockTxHash: lockResult.hash,
  };
}

/**
 * Move escrowed funds. `signers` must be 2 of {client, worker, arbiter}.
 * Pays `amount` to `destination`, then merges the remaining reserve back
 * to `mergeTo` in the same transaction.
 */
export async function settleEscrow({
  srv,
  network = "testnet",
  escrowPublicKey,
  destination,
  amount,
  mergeTo,
  signers, // [Keypair, Keypair]
  memo,
}) {
  const escrowAcct = await loadAccount(srv, escrowPublicKey);
  const builder = new TransactionBuilder(escrowAcct, {
    fee: BASE_FEE,
    networkPassphrase: passphrase(network),
  });
  // Clear anchored data first so the account can merge afterwards.
  for (const name of Object.keys(escrowAcct.data_attr ?? {}))
    builder.addOperation(Operation.manageData({ name, value: null }));
  builder.addOperation(
    Operation.payment({
      destination,
      asset: Asset.native(),
      amount: Number(amount).toFixed(7),
    }),
  );
  if (mergeTo) {
    // Remove non-master signers (subentries block accountMerge), then merge
    // the remaining reserve back.
    for (const s of escrowAcct.signers)
      if (s.key !== escrowPublicKey)
        builder.addOperation(
          Operation.setOptions({ signer: { ed25519PublicKey: s.key, weight: 0 } }),
        );
    builder.addOperation(Operation.accountMerge({ destination: mergeTo }));
  }
  if (memo) builder.addMemo(Memo.text(memo.slice(0, 28)));
  const tx = builder.setTimeout(120).build();
  for (const kp of signers) tx.sign(kp);
  const result = await submit(srv, tx);
  return { txHash: result.hash };
}

/** Anchor a delivery hash from the worker account (proof of what was delivered). */
export async function anchorDelivery({ srv, network = "testnet", worker, deliveryHash, taskId }) {
  const acct = await loadAccount(srv, worker.publicKey());
  const tx = new TransactionBuilder(acct, {
    fee: BASE_FEE,
    networkPassphrase: passphrase(network),
  })
    .addOperation(Operation.manageData({ name: `delivery:${taskId}`.slice(0, 64), value: deliveryHash }))
    .setTimeout(120)
    .build();
  tx.sign(worker);
  const result = await submit(srv, tx);
  return { txHash: result.hash };
}

/** Read escrow state from Horizon: balance, signers, thresholds, anchored data. */
export async function escrowState(srv, escrowPublicKey) {
  const acct = await loadAccount(srv, escrowPublicKey);
  return {
    publicKey: escrowPublicKey,
    balanceXlm: Number(acct.balances.find((b) => b.asset_type === "native")?.balance ?? 0),
    signers: acct.signers.map((s) => ({ key: s.key, weight: s.weight })),
    thresholds: acct.thresholds,
    data: Object.fromEntries(
      Object.entries(acct.data_attr ?? {}).map(([k, v]) => [k, Buffer.from(v, "base64").toString()]),
    ),
  };
}
