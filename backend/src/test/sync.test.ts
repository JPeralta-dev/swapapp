import { IndexedBlock, IndexerRepository, SwapRecord } from "../indexer/ports.js";

class InMemoryIndexerRepository implements IndexerRepository {
    private lastIndexedBlock: bigint | null
    private blocks: Map<bigint, IndexedBlock>
    private swapp: Map<string, SwapRecord>

    constructor() {
        this.blocks = new Map()
        this.swapp = new Map()
        this.lastIndexedBlock = null
    }

    getLastIndexedBlock(): Promise<bigint | null> {
        return new Promise((resolve) => {
            setTimeout(() => {
                resolve(this.lastIndexedBlock)
            }, 2000)
        })
    }
    getBlock(blockNumber: bigint): Promise<IndexedBlock | null> {
        return new Promise((resolve) => {
            setTimeout(() => {
                resolve(this.blocks.get(blockNumber) ?? null)
            }, 2000)
        })
    }
    getBlocksDesc(): Promise<IndexedBlock[]> {
        return new Promise((resolve) => {
            setTimeout(() => {
                const result = [...this.blocks.values()].sort((a,b)=> Number(b.blockNumber) - Number(a.blockNumber) )
                resolve(result)
            }, 2000)
        })
    }
    rollbackTo(commonAncestor: bigint): Promise<void> {
        throw new Error("Method not implemented.");
    }
    saveBatch(params: { blocks: IndexedBlock[]; swaps: SwapRecord[]; toBlock: bigint; }): Promise<void> {
        throw new Error("Method not implemented.");
    }

}