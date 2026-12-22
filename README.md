# Orbit Escrow

**Escrow for agent-to-agent and freelance task payments on Stellar — nobody can rug, not even the app.**

AI agents are getting wallets and paying each other for tasks (x402, MPP). The missing piece is
settlement safety: if an agent pays upfront, the worker can vanish; if it pays on delivery, the
worker works for free on trust. Orbit Escrow locks the payment in a **2-of-3 multisig Stellar
account** — client, worker and arbiter each hold one signer key, the account's master key weight
is **0**, and the threshold is 2:

| Path | Signatures | When |
|---|---|---|
| Release | client + worker | task delivered and accepted |
| Refund | client + arbiter | deadline passed, no delivery |
| Dispute | arbiter + either party | arbiter breaks the tie |

No Soroban contract to deploy or audit, no custody by this app: Stellar's native multisig does
the locking, and every step is a public transaction anyone can verify on Horizon.

On top sits a **policy cage** for the paying agent: per-task and daily caps, asset and worker
allowlists, and expiry bounds, checked in code before any transaction is built — so a
prompt-injected or runaway agent cannot talk its way past the limits. The task spec hash is
anchored on-chain (`manageData`) at funding time, and the worker anchors a delivery hash before
release, so *what was bought* and *what was delivered* are both auditable.

## Verified on Stellar testnet

Full happy path + refund path, run 2026-12-21:

- Escrow funded: [`7ce31c…9cae8`](https://stellar.expert/explorer/testnet/tx/7ce31c47a0daa6de43e0d83deb25f6d573cace645b3d0345f7a8bd4006d9cae8)
- Locked 2-of-3, master weight 0, spec hash anchored: [`afe5de…02f3e3`](https://stellar.expert/explorer/testnet/tx/afe5def400bcffa0b0837f879eb7e23d34034f8ba639d2119d87f0ed3c02f3e3)
- Delivery hash anchored by worker: [`8c4b3e…6bb88`](https://stellar.expert/explorer/testnet/tx/8c4b3ebdcb4a0af1ad1db8da138ef4ac729f3c0c822a34e347588cbb1316bb88)
- Released 25 XLM, client+worker, reserve merged back: [`d241b5…576c54a`](https://stellar.expert/explorer/testnet/tx/d241b51bb3f071102f4d61c10642524cf1daa5098be7fbfd166e8f725576c54a)
- Refund path, client+arbiter: [`3f169b…6493`](https://stellar.expert/explorer/testnet/tx/3f169bfe6c3210b92773297de4a53230bfef5c686092edec8a0cac9cb7596493)

## How to run

Requires Node.js 20+. No API keys, no secrets, no funds (testnet Friendbot pays).

```bash
npm install
npm test        # policy engine unit tests (13 tests)
npm run demo    # full testnet flow: fund -> lock -> deliver -> release, plus refund path
npm start       # web UI + API at http://localhost:8787
```

`npm run demo` creates fresh client/worker/arbiter testnet accounts, runs a policy check,
funds and locks an escrow, anchors a delivery hash, releases 25 XLM with client+worker
signatures, then runs a second escrow down the refund path, and finally shows the policy cage
blocking a rogue 5,000 XLM task. Every transaction hash is printed with an explorer link.
Note: testnet Horizon can be slow; the demo retries network calls and may take a few minutes.

## API

- `GET /api/policy` — current policy
- `POST /api/policy/check` `{task:{worker,asset,amount,expiryHours,specHash}, history?}` → verdict
- `GET /api/escrow/:address` — live escrow state (balance, signers, thresholds, anchored data)
- `GET /api/precheck/:address` — pre-payment worker account safety check (signers, flags, trustlines, reserve)

## How it works

1. **Policy check** (`src/policy.js`) — caps, allowlists, expiry bounds, spec-hash requirement.
2. **Fund + lock** (`src/escrow.js#createEscrow`) — client creates the escrow account with
   amount + reserve buffer; one transaction anchors `spec_hash`/`task_id` via `manageData`,
   adds client/worker/arbiter as weight-1 signers, sets thresholds to 2 and master weight to 0.
   After this the escrow master secret is worthless.
3. **Deliver** — worker anchors the delivery hash on their own account.
4. **Settle** (`settleEscrow`) — any 2 of 3 sign a transaction that clears anchored data,
   pays the destination, removes signer subentries and merges the remaining reserve back.
   One atomic transaction, nothing left locked.

## Honest limitations

- **Expiry is enforced by the arbiter, not the protocol.** A refund needs client+arbiter
  signatures; the arbiter is trusted to only co-sign after the deadline or on a dispute ruling.
  A Soroban contract could enforce time on-chain; multisig trades that for zero deployment and
  zero contract risk. This is stated, not hidden.
- **XLM only in this version.** Other assets (e.g. USDC) need trustlines on the escrow account;
  the policy engine already models assets, the escrow flow does not yet.
- **Arbiter selection is out of scope.** The demo uses a third keypair; production needs a
  reputation/dispute service — which is exactly the business this enables.
- Testnet only as shipped. The same code paths accept `network: "mainnet"`; mainnet use needs
  real key management for the three signers, which this demo deliberately does not do.

## Who it's for

Agent operators paying other agents/services per task, and cross-border freelancers and their
clients who want escrow without a platform holding the money. Stellar's fast, cheap settlement
and native multisig make a fresh escrow account per task practical.

## Licence

MIT
