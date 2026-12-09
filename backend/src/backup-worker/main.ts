import { BackupWorker, readWorkerConfig } from "./worker";

async function main(): Promise<void> {
  process.umask(0o077);
  const worker = new BackupWorker(readWorkerConfig());
  await worker.start();

  if (process.env.BACKUP_RUN_ONCE?.trim().toLowerCase() === "true") {
    const success = await worker.runNow();
    await worker.stop();
    if (!success) process.exitCode = 1;
  }

  const shutdown = async (signal: string) => {
    console.log(`[backup-worker] received ${signal}; stopping`);
    await worker.stop();
    process.exit(0);
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

void main().catch((error) => {
  console.error("[backup-worker] configuration failed", error);
  process.exitCode = 1;
});
