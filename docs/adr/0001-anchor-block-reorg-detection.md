# ADR-0001: Anchor-Block Checkpointing and Bounded Rollback for EVM Reorg Detection

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

EVM networks (and L2 soft confirmations) can undergo chain reorganizations where previously indexed blocks become orphaned. An indexer reading `SwapToken` logs in batches of size `MAX_BLOCK_RANGE` (e.g., 500 blocks) faces two competing constraints:

1. **RPC budget & latency:** Fetching every block header via `eth_getBlockByNumber` across a 500-block batch burns RPC rate limits and bloats the `blocks` table, especially when most blocks emit zero `SwapToken` logs.
2. **Reorg visibility across empty batches:** Persisting *only* blocks that contain swap events leaves a blind spot whenever a batch has zero logs — on the next iteration, `repo.getBlock(lastBlock)` returns `null`, making parent-hash validation impossible.

## Decision

1. **Anchor-block checkpointing:** For every indexed batch `[lastBlock + 1, toBlock]`, persist block headers (`blockNumber`, `blockHash`, `parentHash`, `timestamp`) for every distinct block that emitted a `SwapToken` log **plus `toBlock` itself as an anchor block**:
   ```ts
   const uniqueBlocks = [...new Set([...logs.map((l) => l.blockNumber), toBlock])];
   ```
2. **Parent-hash continuity check:** Before scanning the next batch, fetch `nextBlock = client.getBlock({ blockNumber: lastBlock + 1n })` and verify `localAnchor.blockHash === nextBlock.parentHash`.
3. **Bounded reverse walk to `commonAncestor`:** When a mismatch is detected, load up to the latest `100` persisted blocks in descending order (`PostgresRepositoryAdapter.getBlocksDesc()` with `.limit(100)`) and compare each local hash against the canonical chain until finding the highest matching `commonAncestor` (falling back to `START_BLOCK - 1n` if none match).
4. **Atomic SQL rollback:** Execute `rollbackTo(commonAncestor)` inside a single PostgreSQL transaction — deleting `swaps` and `blocks` with `block_number > commonAncestor` and rewinding `sync_state.last_indexed_block = commonAncestor` — then return `{ isCatchUp: false }` so the worker immediately re-indexes the canonical fork without sleeping.

## Alternatives Considered

1. **Fetch and persist every block header in `[fromBlock, toBlock]`:** Guarantees contiguous local headers, but multiplies RPC calls up to `500x` per empty batch and grows the `blocks` table linearly with chain height regardless of swap volume.
2. **Wait for deep finality confirmations (e.g., 64+ blocks) without rollback logic:** Simpler code, but adds ~12+ minutes of lag on Ethereum mainnet and still fails if an RPC node serves a shallow reorg or deeper L2 reorg.
3. **Persist only blocks containing `SwapToken` events (no anchor block):** Fails to detect reorganizations after empty batches because no local header exists at `lastIndexedBlock`.

## Consequences & Trade-offs

- **Positive:** Cuts per-batch block RPC calls from `N` (e.g., 500) to `K + 1` (`K` = blocks with swaps), down to `1` call on empty batches, while guaranteeing atomic rollback of orphaned swaps and checkpoints.
- **Negative / Accepted Risk:**
  - If a reorg ever invalidates more than `100` persisted block rows (the `.limit(100)` bound), the walk falls back to `START_BLOCK - 1n` and re-indexes from the start block.
  - During sparse swap activity, `commonAncestor` lands on the previous persisted anchor/swap block rather than the exact first divergent block, re-scanning up to `MAX_BLOCK_RANGE` extra blocks (safe because writes are idempotent per [ADR-0002](0002-composite-idempotency-and-numeric-precision.md)).
- **Migration Trigger:** If indexing high-reorg networks or needing exact 1-block rollback granularity under high throughput, retain a contiguous sliding window of the latest `N` block headers (e.g., 64 blocks) or split ingestion into `safe`/`finalized` and `latest` lanes.

## Failure Modes & Verification

- **Multi-block reorg across batches:** Verified in `backend/src/test/sync.test.ts` (`"detects multi-block reorg, rolls back to common ancestor, and re-indexes fork"`), confirming orphaned blocks/swaps are removed, `lastIndexedBlock` rewinds, and the canonical fork is re-indexed.
- **Cold start & empty batches:** Verified in `"cold start and without batch swap"` and `"Range Blocks Correctly"`, confirming `toBlock` is persisted as an anchor block even with zero swap events.
- **Crash mid-rollback:** Mitigated by executing both `DELETE` statements and the `sync_state` `UPDATE` inside a single `db.transaction(...)` in `backend/src/indexer/postgres-repository.ts`.
