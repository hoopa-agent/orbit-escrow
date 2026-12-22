# AGENTS.md — run instructions for judges/agents

- Setup: `npm install` (Node 20+, no env vars, no secrets, no funds needed — testnet Friendbot).
- Tests: `npm test` (policy engine, 13 tests, offline).
- Full on-chain demo: `npm run demo` (creates testnet accounts, funds/locks/releases an
  escrow, runs refund path, prints explorer links; may take a few minutes on slow Horizon).
- Web UI/API: `npm start` then http://localhost:8787
- Verified tx hashes are listed in README.md ("Verified on Stellar testnet").
- Honest limitations are in README.md; expiry is arbiter-enforced, XLM-only, testnet as shipped.
