# ADR-0003: Hexagonal Ports & Adapters for Deterministic Offline TDD

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

Blockchain indexers fail on subtle edge cases: inverted block-range math, cold starts (`lastIndexedBlock === null`), empty batches without logs, multi-block chain reorganizations, and duplicate replays. Reproducing these states against live JSON-RPC endpoints or testnets is slow, non-deterministic, and flaky in CI.

Initially, `syncBatch` imported Drizzle (`db`), Viem (`client`), and `env` directly, coupling core indexing logic to I/O and hiding multiple correctness bugs during early development.

## Decision

1. **Define explicit domain ports (`backend/src/indexer/ports.ts`):**
   - `BlockchainClient`: `getBlockNumber`, `getBlock`, `getLogs`.
   - `IndexerRepository`: `getLastIndexedBlock`, `getBlock`, `getBlocksDesc`, `rollbackTo`, `saveBatch`.
   - `IndexerConfig`: `SWAPAPP_CONTRACT_ADDRESS`, `START_BLOCK`, `MAX_BLOCK_RANGE` (excluding connection secrets `DATABASE_URL` and `RPC_URL`).
2. **Pure orchestration core (`backend/src/indexer/sync.ts`):** Inject `{ client, repo, config }` into `syncBatch` with zero direct imports of `pg`, Drizzle, `dotenv`, or HTTP clients.
3. **Thin infrastructure adapters wired at the entrypoint (`backend/src/index.ts`):**
   - `BlockchainViemAdapter` (`backend/src/indexer/blockchain-repository.ts`) wraps Viem's public client.
   - `PostgresRepositoryAdapter` (`backend/src/indexer/postgres-repository.ts`) encapsulates Drizzle queries and ACID transactions.
4. **Consistent offline testing across the smart-contract layer (`test/swapapp.t.sol`):**
   - Test `Swapapp.swapToken` transfers, zero-custody invariants, and `SwapToken` event emission deterministically using `MockERC20` + `MockV2Router02`.
   - Guard the Arbitrum One mainnet fork test (`testSwapTokenCorrectly`) with `if (usdc.code.length == 0) vm.skip(true);` so CI remains offline and deterministic while still supporting `forge test --fork-url <RPC_URL>`.

## Alternatives Considered

1. **Run Anvil + PostgreSQL for every unit test:** High infrastructure fidelity, but slow feedback loops and complex scripting to trigger deterministic multi-block forks/reorgs on demand.
2. **Module-level mocking (`vi.mock`) of Viem and Drizzle:** Couples tests to ORM and RPC library internals, creating brittle tests that break during dependency updates without proving domain invariants.

## Consequences & Trade-offs

- **Positive:** All 5 Vitest indexer scenarios (`backend/src/test/sync.test.ts`) run in `<10 ms` (excluding runner bootstrap), require zero `.env` secrets or external RPCs in GitHub Actions, and keep infrastructure adapters independently replaceable.
- **Negative / Accepted Risk:**
  - In-memory doubles (`InMemoryIndexerRepository`, `FakeBlockchainClient`) do not catch SQL syntax errors, Drizzle schema drift, PostgreSQL lock contention, or real RPC provider quirks (such as `eth_getLogs` payload limits).
- **Migration Trigger:** Add a CI integration test job backed by a `postgres:16-alpine` service container to verify `PostgresRepositoryAdapter` transactions, constraints, and rollbacks directly against PostgreSQL.

## Failure Modes & Verification

- **Indexer invariants:** Verified in GitHub Actions (`Backend indexer` job: `pnpm run typecheck` + `pnpm test`) covering batch bounds/anchor blocks, cold start, multi-batch catch-up, multi-block reorg rollback, and duplicate replay idempotency.
- **Smart-contract invariants:** Verified in GitHub Actions (`Foundry project` job: `forge fmt --check`, `forge build --sizes`, `forge test -vvv`).
