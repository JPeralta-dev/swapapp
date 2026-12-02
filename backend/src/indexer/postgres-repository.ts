
import { db as dbInstance } from "../db/index.js"
import { blocks, syncState } from "../db/schemas.js"
import { indexerRepository } from "./ports.js"
import { desc } from "drizzle-orm";

export class postgresRepositoryAdapter implements indexerRepository {

    constructor(private db: typeof dbInstance) { }

    async getLastIndexedBlock(): Promise<bigint | null> {
        const [row] = await this.db.select().from(syncState).orderBy(desc(syncState.updatedAt))
        return row.lastIndexedBlock
    }
    getBlock(blockNumber: bigint): Promise<{ blockNumber: bigint; blockHash: `0x${string}`; parentHash: `0x${string}`; timestamp: bigint } | null> {
        throw new Error("Method not implemented.")
    }
    getBlocksDesc(): Promise<{ blockNumber: bigint; blockHash: `0x${string}`; parentHash: `0x${string}`; timestamp: bigint }[]> {
        throw new Error("Method not implemented.")
    }
    rollbackTo(commonAncestor: bigint): Promise<void> {
        throw new Error("Method not implemented.")
    }
    saveBatch(params: { blocks: { blockNumber: bigint; blockHash: `0x${string}`; parentHash: `0x${string}`; timestamp: bigint }[]; swaps: { id: string; txHash: `0x${string}`; logIndex: number; blockNumber: bigint; fromUser: `0x${string}`; tokenIn: `0x${string}`; tokenOut: `0x${string}`; amountIn: string; amountOut: string; timestamp: Date }[]; toBlock: bigint }): Promise<void> {
        throw new Error("Method not implemented.")
    }

}