# SwapApp — EVM Swap Orchestrator & Reorg-Aware Event Indexer

[![CI](https://github.com/JPeralta-dev/swapapp/actions/workflows/test.yml/badge.svg)](https://github.com/JPeralta-dev/swapapp/actions/workflows/test.yml)

Non-custodial Solidity DEX router wrapper (`Swapapp.sol`, Uniswap/SushiSwap V2 compatible) paired with a fault-tolerant, reorg-aware, idempotent **EVM-to-PostgreSQL event indexer** built with TypeScript, Viem, Drizzle ORM, and Hexagonal Architecture.

---

## Problem & Engineering Constraints

Indexing on-chain financial events into a relational database is straightforward on the happy path and silently corrupts data under real failure modes:

1. **RPC range limits & rate budgets:** `eth_getLogs` enforces bounded block ranges, and fetching every block header in a 500-block batch wastes RPC quota when most blocks contain zero swap events.
2. **Chain reorganizations (reorgs):** Unfinalized blocks can be orphaned across batch boundaries; naive checkpoint indexers leave phantom swaps in PostgreSQL forever.
3. **At-least-once delivery & restarts:** Process crashes, `SIGTERM` shutdowns, and reorg rollbacks inevitably replay already-processed block ranges.
4. **Financial precision (`uint256`):** ERC-20 token amounts overflow IEEE-754 `FLOAT` / JS `number` (`2^53 - 1`) and PostgreSQL `BIGINT` (`2^63 - 1`).
5. **Deterministic testability:** Tightly coupling sync logic to live PostgreSQL and external RPC nodes makes multi-block reorg testing flaky and slow in CI.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Chain["EVM Network (Anvil / Arbitrum / Testnet)"]
        User["User Wallet"] -->|approve + swapToken| Swapapp["Swapapp.sol (Non-Custodial)"]
        Swapapp -->|swapExactTokensForTokens| Router["IV2Router02"]
        Router -->|tokenOut| User
        Swapapp -.->|emits SwapToken| RPC["JSON-RPC Node"]
    end

    subgraph Backend["Backend Indexer (Node.js + TypeScript)"]
        Loop["Polling Worker (SIGINT / SIGTERM)"] --> Core["syncBatch Core (Pure Domain)"]
        Core -->|BlockchainClient Port| Viem["BlockchainViemAdapter"]
        Core -->|IndexerRepository Port| PgRepo["PostgresRepositoryAdapter"]
        Viem -->|getBlockNumber / getBlock / getLogs| RPC
    end

    subgraph DB["PostgreSQL 16 (Drizzle ORM)"]
        SyncState["sync_state (checkpoint)"]
        Blocks["blocks (anchor & swap headers)"]
        Swaps["swaps (NUMERIC 78,0 + unique txHash,logIndex)"]
    end

    PgRepo -->|ACID transaction: saveBatch / rollbackTo| SyncState
    PgRepo -->|ACID transaction: saveBatch / rollbackTo| Blocks
    PgRepo -->|ACID transaction: saveBatch / rollbackTo| Swaps
```

### Core Sync Flow (`backend/src/indexer/sync.ts`)
1. **Compute bounded batch:** Reads `lastIndexedBlock` (or `START_BLOCK - 1n` on cold start) and caps `toBlock` at `min(lastBlock + MAX_BLOCK_RANGE, currentBlock)`.
2. **Detect reorgs before scanning:** Compares persisted `localAnchor.blockHash` at `lastBlock` against `nextBlock.parentHash` at `lastBlock + 1`.
3. **Bounded reverse walk & atomic rollback:** On hash mismatch, walks up to the latest `100` persisted blocks descending until finding `commonAncestor` where `network.hash === local.blockHash`, then deletes orphaned `swaps`/`blocks` and rewinds `sync_state` inside one SQL transaction.
4. **Anchor-block persistence & idempotent commit:** Fetches headers only for distinct blocks with `SwapToken` logs **plus `toBlock` as anchor**, writes `blocks` + `swaps` (`ON CONFLICT DO NOTHING`) and upserts `sync_state` atomically.

---

## PostgreSQL Data Model

Defined in [`backend/src/db/schemas.ts`](backend/src/db/schemas.ts):

| Table | Primary Key | Key Columns & Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `sync_state` | `id` (`'swapapp_indexer'`) | `last_indexed_block` (`BIGINT`), `updated_at` | Atomic checkpoint tracking highest indexed `toBlock` |
| `blocks` | `block_number` (`BIGINT`) | `block_hash` (`UNIQUE`), `parent_hash`, `timestamp` | Persisted swap blocks + batch boundary anchors for reorg detection |
| `swaps` | `id` (`UUIDv7`) | **Unique `(tx_hash, log_index)`**, `amount_in` / `amount_out` (`NUMERIC(78, 0)`), indexes on `from_user`, `token_in`, `token_out` | Idempotent, exact-precision `SwapToken` event ledger |

---

## Failure Modes & Mitigations

| Failure Mode | Mitigation Implemented | Verification |
| :--- | :--- | :--- |
| **Multi-block chain reorg** | Parent-hash verification against local anchor + bounded reverse lookup (`.limit(100)`) to `commonAncestor` + single-transaction delete & checkpoint rewind | [`sync.test.ts`](backend/src/test/sync.test.ts) (`detects multi-block reorg...`) |
| **Empty batches (0 swaps)** | Always persists `toBlock` in `blocks` as an anchor block so reorg detection never goes blind while keeping RPC overhead at 1 header call | [`sync.test.ts`](backend/src/test/sync.test.ts) (`cold start and without batch swap`, `Range Blocks Correctly`) |
| **Crash / replay duplicate events** | Composite unique index `swaps_tx_hash_log_index_unique` on `(tx_hash, log_index)` + `ON CONFLICT DO NOTHING` + atomic checkpoint transaction | [`sync.test.ts`](backend/src/test/sync.test.ts) (`verify Idempotency`), [`schemas.ts`](backend/src/db/schemas.ts) |
| **`uint256` precision overflow** | `NUMERIC(78, 0)` in PostgreSQL + `bigint` / decimal string mapping in TypeScript (never `FLOAT` or `Number`) | [`schemas.ts`](backend/src/db/schemas.ts), [`sync.ts`](backend/src/indexer/sync.ts) |
| **Container stop / process signal** | Shared `SIGINT` / `SIGTERM` shutdown handler halts polling loop and closes PostgreSQL pool (`db.$client.end()`) | [`index.ts`](backend/src/index.ts) |
| **Flaky CI on public RPCs** | Hexagonal ports with in-memory fakes in Vitest + deterministic `MockV2Router02` unit tests in Foundry (fork test auto-skipped offline) | [`.github/workflows/test.yml`](.github/workflows/test.yml) |

---

## Architecture Decision Records (ADRs)

Key design trade-offs, rejected alternatives, and migration triggers are documented in [`docs/adr/`](docs/adr/):

- **[ADR-0001: Anchor-Block Checkpointing and Bounded Rollback for EVM Reorg Detection](docs/adr/0001-anchor-block-reorg-detection.md)** — Avoiding `500x` header RPC calls per batch without losing reorg visibility.
- **[ADR-0002: Composite Event Idempotency (txHash, logIndex) and NUMERIC(78, 0) Precision](docs/adr/0002-composite-idempotency-and-numeric-precision.md)** — Handling multicall multi-swap transactions, at-least-once replays, and full `uint256` range safely.
- **[ADR-0003: Hexagonal Ports & Adapters for Deterministic Offline TDD](docs/adr/0003-hexagonal-ports-for-deterministic-tdd.md)** — Decoupling `syncBatch` and Foundry unit tests from external I/O for fast, reliable CI.

---

## Quick Start

### Prerequisites
- **Node.js 24+**, **pnpm 9.2+**, **Docker** (for local PostgreSQL), and **Foundry** (`forge`, `anvil`) for smart contracts.

### 1. Start PostgreSQL & Run Backend Tests
```bash
# Start PostgreSQL 16 (with healthcheck & persistent volume)
docker compose up -d

# Configure backend environment (pre-aligned with docker-compose.yml defaults)
cp backend/.env.example backend/.env

# Install dependencies, typecheck, and run deterministic TDD suite
cd backend
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
```

### 2. Push Database Schema & Run Indexer Worker
```bash
cd backend
pnpm db:push
pnpm dev
```

### 3. Build & Test Smart Contracts (Foundry)
```bash
# Offline deterministic unit tests (MockERC20 + MockV2Router02 + SwapToken event check)
forge fmt --check
forge build --sizes
forge test -vvv

# Optional: run the Arbitrum One mainnet fork swap test against a real RPC
forge test --match-test testSwapTokenCorrectly --fork-url <ARBITRUM_RPC_URL> -vvv
```

---

## Project Structure

```text
swapapp/
├── .github/workflows/test.yml      # CI: Foundry (fmt, build, test) + Backend (typecheck, Vitest)
├── docker-compose.yml              # Local PostgreSQL 16 with healthcheck & named volume
├── docs/adr/                       # Architecture Decision Records (0001–0003)
├── src/
│   ├── swapapp.sol                 # Non-custodial V2 swap wrapper emitting SwapToken
│   ├── interface/I2Router02.sol    # Minimal Uniswap/SushiSwap V2 Router interface
│   ├── mocktoken.sol               # Mintable MockERC20 for local & unit tests
│   └── mockRouter.sol              # Deterministic MockV2Router02 for offline Foundry tests
├── script/                         # Foundry deployment scripts (DeployMocks, DeploySwapapp)
├── test/swapapp.t.sol              # Offline unit tests + guarded Arbitrum fork test
└── backend/
    ├── .env.example                # Zod-validated environment configuration template
    ├── drizzle.config.ts           # Drizzle Kit PostgreSQL schema configuration
    └── src/
        ├── index.ts                # Composition root, polling loop, SIGINT/SIGTERM shutdown
        ├── config/env.ts           # Fail-fast Zod environment validation
        ├── blockchain/client.ts    # Viem HTTP public client
        ├── db/                     # Drizzle client & PostgreSQL schema (sync_state, blocks, swaps)
        ├── indexer/
        │   ├── ports.ts            # Hexagonal domain ports (BlockchainClient, IndexerRepository)
        │   ├── sync.ts             # Core batching, reorg detection, rollback & idempotent sync
        │   ├── blockchain-repository.ts
        │   └── postgres-repository.ts
        └── test/sync.test.ts       # Deterministic TDD suite (5 scenarios via in-memory doubles)
```

---

## Current Scope & Next Milestones

- [x] Non-custodial `Swapapp` contract + offline Foundry unit tests + guarded Arbitrum fork test
- [x] Hexagonal EVM event indexer with anchor-block reorg detection, atomic rollback, and `(txHash, logIndex)` idempotency
- [x] Reproducible local PostgreSQL (`docker-compose.yml`), fail-fast Zod env config, and green dual-job GitHub Actions CI
- [x] Architecture Decision Records (`docs/adr/0001`–`0003`)
- [ ] Deploy and verify `Swapapp.sol` on Sepolia / Arbitrum Sepolia and record verified contract address here
- [ ] Add PostgreSQL service-container integration tests in CI covering `PostgresRepositoryAdapter` transactions end-to-end
- [ ] Replace fixed failure threshold (`consecutiveError >= 3`) with exponential backoff + jitter and structured JSON logging
- [ ] Expose read-only query API (`GET /swaps`, `GET /tokens/:address/stats`) on top of the indexed PostgreSQL tables
