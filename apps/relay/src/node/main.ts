import { loadConfig } from "./config.ts";
import { startRelay } from "./server.ts";

const config = loadConfig();
const running = await startRelay({ config });

async function shutdown(): Promise<void> {
  await running.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
