import { BlockchainClient } from "./ports.js";
import { client } from '../blockchain/client.js'
import { parseAbiItem } from "viem";
import env from "../config/env.js";

export class BlockchainViemAdapter implements BlockchainClient {
    constructor(private clt: typeof client) { }
    async getBlockNumber(): Promise<bigint> {
        return await this.clt.getBlockNumber()
    }
    async getBlock(args: { blockNumber: bigint; }): Promise<{ number: bigint; hash: `0x${string}`; parentHash: `0x${string}`; timestamp: bigint; }> {
        return await this.clt.getBlock({ blockNumber: args.blockNumber })
    }
    async getLogs(args: { address: `0x${string}`, event: any, fromBlock: bigint, toBlock: bigint }): Promise<any[]> {
        return await this.clt.getLogs({
            address: args.address, //contrato que vamos a estar observando
            event: args.event,
            fromBlock: args.fromBlock,
            toBlock: args.toBlock
        })
    }


}