# ADR-0002: Composite Event Idempotency (txHash, logIndex) and NUMERIC(78, 0) Precision

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

An EVM event indexer operates under **at-least-once** delivery semantics: worker restarts (`SIGINT`/`SIGTERM`), RPC timeouts, or reorg rollbacks to an earlier anchor block inevitably replay block ranges that contain already-indexed `SwapToken` logs.

Separately, ERC-20 token quantities on EVM chains are `uint256` integers (up to `2^256 - 1`, ~1.15 × 10^77). Storing or computing token amounts with floating-point types (`FLOAT` / `DOUBLE PRECISION` / JS `number`) silently introduces precision drift above `2^53 - 1`, and PostgreSQL `BIGINT` overflows at `2^63 - 1` (~9.22 tokens with 18 decimals).

## Decision

1. **Composite idempotency key in PostgreSQL:** Define a composite unique index `swaps_tx_hash_log_index_unique` on `(tx_hash, log_index)` in `backend/src/db/schemas.ts`, and write events using `INSERT ... ON CONFLICT DO NOTHING` (`onConflictDoNothing()`) inside `PostgresRepositoryAdapter.saveBatch()`.
2. **Time-ordered surrogate primary key:** Keep `UUIDv7` as the row primary key (`swaps.id`) for B-tree insert locality while enforcing business uniqueness strictly on `(tx_hash, log_index)`.
3. **Exact fixed-point storage for `uint256`:** Store `amount_in` and `amount_out` as `NUMERIC(78, 0)` in PostgreSQL (covering all 78 decimal digits of `uint256` with zero fractional rounding) and serialize them from TypeScript `bigint` directly to decimal strings — never passing through `Number`/`FLOAT`.
4. **Atomic batch commit:** Persist `blocks`, `swaps`, and the `sync_state` checkpoint upsert (`ON CONFLICT DO UPDATE`) in a single PostgreSQL transaction so `last_indexed_block` never advances ahead of persisted data.

## Alternatives Considered

1. **Unique constraint on `tx_hash` alone:** Incorrect in EVM systems — a single transaction (e.g., via a router aggregator or multicall contract) can legitimately emit multiple `SwapToken` logs, differing only by `log_index`.
2. **Application-side `SELECT` before `INSERT`:** Adds extra database round-trips, is vulnerable to race conditions under concurrent writers, and fails to enforce integrity at the database constraint layer.
3. **`DOUBLE PRECISION` / `FLOAT` or `BIGINT` for amounts:** `FLOAT` violates financial data integrity via rounding drift; `BIGINT` overflows standard 18-decimal ERC-20 amounts.
4. **`TEXT` / `VARCHAR` for amounts:** Preserves exact digits, but prevents safe SQL-side numeric aggregations (`SUM`, `ORDER BY`) without error-prone casts.

## Consequences & Trade-offs

- **Positive:** Replaying any block range is side-effect-free; exact `uint256` values survive storage and SQL aggregation without rounding errors; `blocks`, `swaps`, and `sync_state` remain atomically consistent on crashes.
- **Negative / Accepted Risk:**
  - `NUMERIC(78, 0)` uses slightly more storage and CPU than fixed-width `BIGINT`.
  - `ON CONFLICT DO NOTHING` assumes canonical log immutability for `(tx_hash, log_index)`; any orphaned logs from a reorg must be deleted via `rollbackTo` before re-indexing (handled by [ADR-0001](0001-anchor-block-reorg-detection.md)).
- **Migration Trigger:** If analytical dashboards query tens of millions of swaps with strict p99 latency targets, introduce pre-aggregated materialized views/rollups while keeping `swaps` as the exact `NUMERIC(78, 0)` ledger of record.

## Failure Modes & Verification

- **Replayed batch after checkpoint rewind:** Verified in `backend/src/test/sync.test.ts` (`"verify Idempotency"`), rewinding `lastIndexedBlock` from `104n` to `99n`, re-running `syncBatch`, and asserting `repo.swaps.size === 1`.
- **Database constraint enforcement:** Defined in `backend/src/db/schemas.ts` (`uniqueIndex("swaps_tx_hash_log_index_unique")` and `numeric(..., { precision: 78, scale: 0 })`).
- **Known gap:** Current CI verifies idempotency against `InMemoryIndexerRepository`; adding a PostgreSQL integration test against a live `postgres:16-alpine` container is planned next to verify Drizzle SQL and constraint behavior end-to-end.
