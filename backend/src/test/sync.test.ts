import { BlockchainClient, IndexedBlock, IndexerRepository, SwapRecord } from "../indexer/ports.js";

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
                const result = [...this.blocks.values()].sort((a, b) => Number(b.blockNumber) - Number(a.blockNumber))
                resolve(result)
            }, 2000)
        })
    }
    rollbackTo(commonAncestor: bigint): Promise<void> {
        return new Promise((resolve) => {
            for (const [key, value] of this.blocks) {
                if (value.blockNumber > commonAncestor) {
                    this.blocks.delete(key)
                }
            }

            for (const [key, value] of this.swapp) {
                if (value.blockNumber > commonAncestor) {
                    this.swapp.delete(key)
                }
            }

            this.lastIndexedBlock = commonAncestor

            resolve

        })
    }
    saveBatch(params: { blocks: IndexedBlock[]; swaps: SwapRecord[]; toBlock: bigint; }): Promise<void> {
        return new Promise((resolve) => {
            params.blocks.forEach((value) => {
                this.blocks.set(value.blockNumber, value)
            })

            params.swaps.forEach((value) => {
                this.swapp.set(`${value.txHash}:${value.logIndex}`, value)
            })


            this.lastIndexedBlock = params.toBlock
        })
    }

}


class FakeBlockchainClient implements BlockchainClient {
    private headBlock: bigint
    private blocks: Map<bigint, { number: bigint, hash: `0x${string}`, parentHash: `0x${string}`, timestamp: bigint }>
    private logs: any[]

    constructor () {
        this.headBlock = 0n
        this.blocks = new Map()
        this.logs = []
    }
    
    getBlockNumber(): Promise<bigint> {
        return new Promise((resolve) => {
            resolve(this.headBlock)
        })
    }
    getBlock(args: { blockNumber: bigint; }): Promise<{ number: bigint; hash: `0x${string}`; parentHash: `0x${string}`; timestamp: bigint; }> {
        return new Promise((resolve) => {
            resolve(this.blocks.get(args.blockNumber)!)
        })
    }
    getLogs(args: { address: `0x${string}`; event: any; fromBlock: bigint; toBlock: bigint; }): Promise<any[]> {
        return new Promise((resolve) => {
            const result = this.logs.filter((value) => {
                if (args.address === value.adress &&
                    args.event === value.event &&
                    args.fromBlock >= value.blockNumber &&
                    args.toBlock <= value.blockNumber
                ) {
                    return value
                }
            })
            resolve(result)
        })
    }
    
}