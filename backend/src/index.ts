import { client } from './blockchain/client.js';
import env from './config/env.js';
import { db } from './db/index.js';
import { BlockchainViemAdapter } from './indexer/blockchain-repository.js';
import { PostgresRepositoryAdapter } from './indexer/postgres-repository.js';
import { syncBatch } from './indexer/sync.js';

function sleep(ms: number) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms)
    })
}

const errorTasks: unknown[] = []


const POLL_INTERVAL_MS = 5000
let isRunning = true

async function shutdown(signal: NodeJS.Signals) {
    console.log(`Received ${signal}. Shutting down indexer...`)
    isRunning = false
    await db.$client.end()
    process.exit(0)
}

process.on("SIGINT", () => void shutdown("SIGINT"))
process.on("SIGTERM", () => void shutdown("SIGTERM"))

let consecutiveError = 0
const clientBlockchainInstace = new BlockchainViemAdapter(client)
const dbPostgresInstance = new PostgresRepositoryAdapter(db)
// esta parte me genera dudas pero vamos a intentar resolverlo.
while (isRunning) {

    try {
        const result = await syncBatch({ client: clientBlockchainInstace, repo: dbPostgresInstance, config: env })
        if (result?.isCatchUp) {
            await sleep(POLL_INTERVAL_MS)
        }
        consecutiveError = 0
    } catch (error) { 
        errorTasks.push(error)
        consecutiveError += 1
        if (consecutiveError >= 3) {
            isRunning = false
            console.error("Indexer stopped after 3 failures")
        }
    }

}