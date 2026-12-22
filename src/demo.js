// End-to-end testnet demo: `npm run demo`
// Creates client/worker/arbiter testnet accounts (Friendbot), funds a
// policy-checked escrow, anchors delivery, releases with client+worker,
// then runs a second escrow that refunds with client+arbiter.
// Prints every transaction hash for judge verification.

import { createHash } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { DEFAULT_POLICY, checkTask } from "./policy.js";
import {
  server, friendbot, createEscrow, settleEscrow, anchorDelivery,
  escrowState, xlmBalance,
} from "./escrow.js";

const srv = server("testnet");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const explorer = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;

async function fundedAccount(label) {
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  console.log(`${label}: ${kp.publicKey()} (${await xlmBalance(srv, kp.publicKey())} XLM)`);
  return kp;
}

const client = await fundedAccount("client (AI agent operator)");
const worker = await fundedAccount("worker (agent/service)");
const arbiter = await fundedAccount("arbiter");

// --- Task 1: happy path, release on delivery -------------------------------
const spec = "Translate the attached 800-word document EN->ZH, glossary honoured.";
const task = {
  worker: worker.publicKey(), asset: "XLM", amount: 25,
  expiryHours: 72, specHash: sha(spec),
};
const check = checkTask(DEFAULT_POLICY, task);
console.log("\npolicy check:", check.ok ? "PASS" : `BLOCKED ${check.violations}`);
if (!check.ok) process.exit(1);

const escrow1 = await createEscrow({
  srv, client, worker: worker.publicKey(), arbiter: arbiter.publicKey(),
  amount: task.amount, specHash: task.specHash, taskId: "demo-1",
});
console.log("escrow funded:", explorer(escrow1.fundTxHash));
console.log("escrow locked 2-of-3:", explorer(escrow1.lockTxHash));
console.log("state:", JSON.stringify(await escrowState(srv, escrow1.escrowPublicKey), null, 2));

const delivery = await anchorDelivery({
  srv, worker, deliveryHash: sha("translated-document-v1"), taskId: "demo-1",
});
console.log("delivery anchored:", explorer(delivery.txHash));

const workerBefore = await xlmBalance(srv, worker.publicKey());
const release = await settleEscrow({
  srv, escrowPublicKey: escrow1.escrowPublicKey,
  destination: worker.publicKey(), amount: task.amount,
  mergeTo: client.publicKey(), signers: [client, worker],
  memo: "orbit-escrow:release:demo-1",
});
console.log("released client+worker:", explorer(release.txHash));
console.log(`worker balance ${workerBefore} -> ${await xlmBalance(srv, worker.publicKey())} XLM`);

// --- Task 2: no delivery, refund via client+arbiter -----------------------
const escrow2 = await createEscrow({
  srv, client, worker: worker.publicKey(), arbiter: arbiter.publicKey(),
  amount: 10, specHash: sha("Summarise this repo in 200 words."), taskId: "demo-2",
});
console.log("\nescrow2 funded:", explorer(escrow2.fundTxHash));
const clientBefore = await xlmBalance(srv, client.publicKey());
const refund = await settleEscrow({
  srv, escrowPublicKey: escrow2.escrowPublicKey,
  destination: client.publicKey(), amount: 10,
  mergeTo: client.publicKey(), signers: [client, arbiter],
  memo: "orbit-escrow:refund:demo-2",
});
console.log("refunded client+arbiter:", explorer(refund.txHash));
console.log(`client balance ${clientBefore} -> ${await xlmBalance(srv, client.publicKey())} XLM`);

// --- Policy cage demo: runaway agent gets blocked --------------------------
const rogue = checkTask(DEFAULT_POLICY, { ...task, amount: 5000 });
console.log("\nrogue 5000 XLM task:", rogue.ok ? "ALLOWED (bug!)" : `BLOCKED — ${rogue.violations[0]}`);
console.log("\ndemo complete");
