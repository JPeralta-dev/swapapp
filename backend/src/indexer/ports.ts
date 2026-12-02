export type SwapRecord = {
    id: string;
    txHash: `0x${string}`;
    logIndex: number;
    blockNumber: bigint;
    fromUser: `0x${string}`;
    tokenIn: `0x${string}`;
    tokenOut: `0x${string}`;
    amountIn: string;
    amountOut: string;
    timestamp: Date;
}

export type IndexedBlock = {
    blockNumber: bigint;
    blockHash: string;
    parentHash: string;
    timestamp: Date;
}



export type IndexerConfig = {
    SWAPAPP_CONTRACT_ADDRESS: `0x${string}`;
    START_BLOCK: bigint;
    MAX_BLOCK_RANGE: bigint;
}

export interface IndexerRepository {
    getLastIndexedBlock(): Promise<bigint | null>
    getBlock(blockNumber: bigint): Promise<IndexedBlock | null>
    getBlocksDesc(): Promise<IndexedBlock[]>
    rollbackTo(commonAncestor: bigint): Promise<void>
    saveBatch(params: { blocks: IndexedBlock[]; swaps: SwapRecord[]; toBlock: bigint }): Promise<void>
}

export interface BlockchainClient {
    getBlockNumber(): BigInt
    getBlock(): BigInt
    getLogs(): BigInt
}