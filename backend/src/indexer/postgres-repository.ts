
import { requestExecute } from "viem/zksync";
import { db as dbInstance } from "../db/index.js"
import { blocks, swaps, syncState } from "../db/schemas.js"
import { IndexedBlock, IndexerRepository, SwapRecord } from "./ports.js"
import { desc, eq, gt } from "drizzle-orm";

export class postgresRepositoryAdapter implements IndexerRepository {

    constructor(private db: typeof dbInstance) { }

    async getLastIndexedBlock(): Promise<bigint | null> {
        const [row] = await this.db.select().from(syncState).orderBy(desc(syncState.updatedAt))
        return row.lastIndexedBlock
    }
    async getBlock(blockNumber: bigint): Promise<IndexedBlock | null> {
        const [row] = await this.db.select().from(blocks).where(eq(blocks.blockNumber, blockNumber))
        return row
    }
    async getBlocksDesc(): Promise<IndexedBlock[]> {
        return await this.db.select().from(blocks).orderBy(desc(blocks.blockNumber))
    }
    async rollbackTo(commonAncestor: bigint): Promise<void> {

        await this.db.transaction(async (tx) => {


            await tx
                .delete(swaps)
                .where(gt(swaps.blockNumber, commonAncestor))

            await tx
                .delete(blocks)
                .where(gt(blocks.blockNumber, commonAncestor))

            await tx
                .update(syncState)
                .set({ updatedAt: new Date(), lastIndexedBlock: commonAncestor })
                .where(eq(syncState.id, "swapapp_indexer"))
        })
    }
    async saveBatch(params: { blocks: IndexedBlock[]; swaps: SwapRecord[]; toBlock: bigint }): Promise<void> {

        await this.db.transaction(async (tx) => {


            await tx
                .insert(blocks)
                .values(params.blocks)
                .onConflictDoNothing()
                .returning()

            if (params.swaps.length > 1) {
                await tx
                    .insert(swaps)
                    .values(params.swaps)
                    .onConflictDoNothing() // idempotente
                    .returning()
            }

            await tx
                .insert(syncState)
                .values({
                    id: "swapapp_indexer",
                    lastIndexedBlock: params.toBlock,
                    updatedAt: new Date()
                })
                .onConflictDoUpdate({
                    target: syncState.id,
                    set: {
                        lastIndexedBlock: params.toBlock,
                        updatedAt: new Date()
                    }
                })


        })
    }

}