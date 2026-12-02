import type {
    BlockchainClient,
    IndexedBlock,
    IndexerConfig,
    IndexerRepository,
    SwapRecord,
} from "../indexer/ports.js";

import { expect, test } from 'vitest'
import { syncBatch } from "../indexer/sync.js";
import { exec } from "node:child_process";


type FakeBlock = {
    number: bigint;
    hash: `0x${string}`;
    parentHash: `0x${string}`;
    timestamp: bigint;
};

type FakeSwapLog = {
    address: `0x${string}`;
    blockNumber: bigint;
    transactionHash: `0x${string}`;
    logIndex: number;
    args: {
        fromUser: `0x${string}`;
        tokenIn: `0x${string}`;
        tokenOut: `0x${string}`;
        amountIn: bigint;
        amountOut: bigint;
    };
};

const CONTRACT_ADDRESS = "0x1111111111111111111111111111111111111111" as const;

const makeConfig = (overrides: Partial<IndexerConfig> = {}): IndexerConfig => ({
    SWAPAPP_CONTRACT_ADDRESS: CONTRACT_ADDRESS,
    START_BLOCK: 100n,
    MAX_BLOCK_RANGE: 10n,
    ...overrides,
});

const makeHash = (blockNumber: bigint, branchPrefix = "aa"): `0x${string}` => {
    const safeNum = blockNumber < 0n ? 0n : blockNumber;
    return `0x${branchPrefix}${safeNum.toString(16).padStart(62, "0")}`;
};

/** Genera una cadena válida donde cada bloque enlaza su parentHash con el hash anterior */
const makeChain = (
    fromBlock: bigint,
    toBlock: bigint,
    branchPrefix = "aa"
): FakeBlock[] => {
    const chain: FakeBlock[] = [];
    for (let n = fromBlock; n <= toBlock; n++) {
        chain.push({
            number: n,
            hash: makeHash(n, branchPrefix),
            parentHash: makeHash(n - 1n, branchPrefix),
            timestamp: 1_700_000_000n + n * 12n,
        });
    }
    return chain;
};

/** Crea un fork para probar reorgs conservando la cadena original hasta commonAncestor */
const makeFork = (
    baseChain: FakeBlock[],
    commonAncestor: bigint,
    newHead: bigint,
    forkPrefix = "bb"
): FakeBlock[] => {
    const intact = baseChain.filter((b) => b.number <= commonAncestor);
    const forkBlocks: FakeBlock[] = [];

    for (let n = commonAncestor + 1n; n <= newHead; n++) {
        const parentHash =
            n === commonAncestor + 1n
                ? intact.at(-1)!.hash
                : makeHash(n - 1n, forkPrefix);

        forkBlocks.push({
            number: n,
            hash: makeHash(n, forkPrefix),
            parentHash,
            timestamp: 1_700_000_000n + n * 12n,
        });
    }
    return [...intact, ...forkBlocks];
};

/** Crea un log de SwapToken con valores válidos por defecto (solo sobreescribes lo que necesites) */
const makeSwapLog = (
    overrides: Partial<FakeSwapLog> & { blockNumber: bigint }
): FakeSwapLog => ({
    address: CONTRACT_ADDRESS,
    transactionHash: makeHash(overrides.blockNumber * 1000n + BigInt(overrides.logIndex ?? 0), "ff"),
    logIndex: 0,
    args: {
        fromUser: "0x2222222222222222222222222222222222222222",
        tokenIn: "0x3333333333333333333333333333333333333333",
        tokenOut: "0x4444444444444444444444444444444444444444",
        amountIn: 1_000_000_000_000_000_000n,
        amountOut: 2_500_000_000n,
    },
    ...overrides,
});

/** Convierte un FakeBlock a IndexedBlock por si necesitas pre-cargar el repo directo */
const toIndexedBlock = (b: FakeBlock): IndexedBlock => ({
    blockNumber: b.number,
    blockHash: b.hash,
    parentHash: b.parentHash,
    timestamp: new Date(Number(b.timestamp) * 1000),
});

class InMemoryIndexerRepository implements IndexerRepository {
    public lastIndexedBlock: bigint | null;
    public blocks: Map<bigint, IndexedBlock>;
    public swaps: Map<string, SwapRecord>;

    constructor(initial?: {
        lastIndexedBlock?: bigint | null;
        blocks?: IndexedBlock[];
        swaps?: SwapRecord[];
    }) {
        this.lastIndexedBlock = initial?.lastIndexedBlock ?? null;
        this.blocks = new Map((initial?.blocks ?? []).map((b) => [b.blockNumber, b]));
        this.swaps = new Map(
            (initial?.swaps ?? []).map((s) => [`${s.txHash}:${s.logIndex}`, s])
        );
    }

    async getLastIndexedBlock(): Promise<bigint | null> {
        return this.lastIndexedBlock;
    }

    async getBlock(blockNumber: bigint): Promise<IndexedBlock | null> {
        return this.blocks.get(blockNumber) ?? null;
    }

    async getBlocksDesc(): Promise<IndexedBlock[]> {
        return [...this.blocks.values()].sort((a, b) =>
            b.blockNumber > a.blockNumber ? 1 : b.blockNumber < a.blockNumber ? -1 : 0
        );
    }

    async rollbackTo(commonAncestor: bigint): Promise<void> {
        for (const [key, value] of this.blocks) {
            if (value.blockNumber > commonAncestor) this.blocks.delete(key);
        }
        for (const [key, value] of this.swaps) {
            if (value.blockNumber > commonAncestor) this.swaps.delete(key);
        }
        this.lastIndexedBlock = commonAncestor;
    }

    async saveBatch(params: {
        blocks: IndexedBlock[];
        swaps: SwapRecord[];
        toBlock: bigint;
    }): Promise<void> {
        params.blocks.forEach((b) => {
            if (!this.blocks.has(b.blockNumber)) {
                return this.blocks.set(b.blockNumber, b)
            }
            
        });
        params.swaps.forEach((s) => {
            console.log(this.swaps.has(`${s.txHash}:${s.logIndex}`));
            if (!this.swaps.has(`${s.txHash}:${s.logIndex}`)) {
                console.log("No te tengo aunnnn");
                
                console.log(this.swaps);
                
                return this.swaps.set(`${s.txHash}:${s.logIndex}`, s)
            }

            console.log("Ya tengo todos sin duplicar");
            
        });
        this.lastIndexedBlock = params.toBlock;
    }
}

class FakeBlockchainClient implements BlockchainClient {
    public headBlock: bigint;
    public blocks: Map<bigint, FakeBlock>;
    public logs: FakeSwapLog[];

    constructor(initial?: { chain?: FakeBlock[]; logs?: FakeSwapLog[]; headBlock?: bigint }) {
        const chain = initial?.chain ?? [];
        this.blocks = new Map(chain.map((b) => [b.number, b]));
        this.logs = initial?.logs ?? [];
        this.headBlock = initial?.headBlock ?? chain.at(-1)?.number ?? 0n;
    }

    /** Útil para simular que la red avanza o sufre un reorg entre dos llamadas a syncBatch */
    setChain(chain: FakeBlock[], logs: FakeSwapLog[] = this.logs) {
        this.blocks = new Map(chain.map((b) => [b.number, b]));
        this.logs = logs;
        this.headBlock = chain.at(-1)?.number ?? 0n;
    }

    async getBlockNumber(): Promise<bigint> {
        return this.headBlock;
    }

    async getBlock(args: { blockNumber: bigint }): Promise<FakeBlock> {
        const block = this.blocks.get(args.blockNumber);
        if (!block) throw new Error(`FakeBlockchainClient: block ${args.blockNumber} not seeded`);
        return block;
    }

    async getLogs(args: {
        address: `0x${string}`;
        event: any;
        fromBlock: bigint;
        toBlock: bigint;
    }): Promise<FakeSwapLog[]> {
        return this.logs.filter(
            (log) =>
                log.address.toLowerCase() === args.address.toLowerCase() &&
                log.blockNumber >= args.fromBlock &&
                log.blockNumber <= args.toBlock
        );
    }
}

// lkado de los test compleots



// test 1 
test("Range Blocks Correctly", async () => {
    const config = makeConfig({ START_BLOCK: 100n, MAX_BLOCK_RANGE: 5n });
    const client = new FakeBlockchainClient({
        chain: makeChain(100n, 112n),
        logs: [makeSwapLog({ blockNumber: 102n })],
    });
    const repo = new InMemoryIndexerRepository();
    const result = await syncBatch({ client, repo, config })

    const resultSearchInrepo = await repo.getLastIndexedBlock()
    const [resultOrderByBlockNumber] = [...repo.swaps.values()]

    expect(result?.isCatchUp).toBe(false) // Revisamos clarmaente si esta actualizado, es falso ya que empezamos desde 100n y si hay transaciones 
    expect(resultSearchInrepo).toBe(104n)// Validamos que el ultimo blcoque guardado es to block o hasta donde llego para tener el checkpoint si hay reorg tiene que se Toblock de la primera vuelta
    expect(resultOrderByBlockNumber.blockNumber).toBe(102n)// Validamos que solo exista un Swap que es el valido

    expect(resultSearchInrepo).not.toBe(102n)

    expect(repo.swaps.size).toBe(1)
    expect(repo.blocks.size).toBe(2)

    expect(repo.blocks.has(104n)).toBe(true)
})

test("cold start and without batch swap", async () => {
    const config = makeConfig({ START_BLOCK: 100n, MAX_BLOCK_RANGE: 10n });
    const client = new FakeBlockchainClient({
        chain: makeChain(100n, 105n),
        logs: [],
    })
    const repo = new InMemoryIndexerRepository();
    expect(repo.lastIndexedBlock).toBe(null)
    const result = await syncBatch({ client, repo, config })
    // Con esta condicion primero debe retornar true, debe haber guardado el toBlock tanto el blocks como en synstate, verificar que luego de esto si actualice
    expect(repo.lastIndexedBlock).toBe(105n)
    expect(repo.blocks.has(105n)).toBe(true)
    expect(repo.swaps.size).toBe(0)
    expect(result?.isCatchUp).toBe(true)
})

test("multi lote and verify if can have current swap", async () => {
    const config = makeConfig({ START_BLOCK: 100n, MAX_BLOCK_RANGE: 5n });
    const client = new FakeBlockchainClient({
        chain: makeChain(100n, 107n),
        logs: [],
    })
    const repo = new InMemoryIndexerRepository();

    const laps1 = await syncBatch({ client, repo, config })
    expect(repo.blocks.has(104n)).toBe(true)
    expect(laps1?.isCatchUp).toBe(false)
    expect(repo.swaps.size).toBe(0)
    expect(repo.lastIndexedBlock).toBe(104n)

    const laps2 = await syncBatch({ client, repo, config })
    expect(repo.blocks.has(107n)).toBe(true)
    expect(laps2?.isCatchUp).toBe(true)
    expect(repo.swaps.size).toBe(0)
    expect(repo.lastIndexedBlock).toBe(107n)

    const lapsFinal = await syncBatch({ client, repo, config })
    console.log(lapsFinal);

    expect(lapsFinal?.isCatchUp).toBe(undefined)
})
test("Reorg multi-bloque + rollback", async () => {
    const config = makeConfig({ START_BLOCK: 100n, MAX_BLOCK_RANGE: 5n });
    const client = new FakeBlockchainClient({
        chain: makeChain(100n, 105n),
        logs: [makeSwapLog({ blockNumber: 101n }), makeSwapLog({ blockNumber: 104n })],
    })
    const repo = new InMemoryIndexerRepository();

    const laps1 = await syncBatch({ client, repo, config })

    expect(repo.blocks.size).toBe(2)
    expect(repo.blocks.has(104n))
    expect(repo.swaps.size).toBe(2)

    client.setChain(makeFork(makeChain(100n, 105n), 102n, 106n))

    const laps2 = await syncBatch({ client, repo, config })

    expect(laps2?.isCatchUp).toBe(false)
    expect(repo.blocks.has(104n)).toBe(false)
    expect(repo.swaps.size).toBe(1) 
    expect(repo.blocks.size).toBe(1)

    const lapsFinal = await syncBatch({ client, repo, config })
    expect(lapsFinal?.isCatchUp).toBe(true)
    expect(repo.blocks.has(106n)).toBe(true)
    expect(repo.swaps.size).toBe(2)


})
test("verify Idempotency", async () => {

    const config = makeConfig({ START_BLOCK: 100n, MAX_BLOCK_RANGE: 5n });
    const client = new FakeBlockchainClient({
        chain: makeChain(100n, 104n),
        logs: [makeSwapLog({ blockNumber: 102n }), makeSwapLog({ blockNumber: 104n })],
    })
    const repo = new InMemoryIndexerRepository();

    const laps1 = await syncBatch({client, repo, config})
    const [key] = repo.swaps.keys()

    expect(repo.swaps.size).toBe(1)
    
    console.log(key);
    
    repo.lastIndexedBlock = 99n

    const laps2 = await syncBatch({ client, repo, config })
    expect(repo.swaps.size).toBe(1)

})
