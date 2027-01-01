import type { Worker as WorkerType } from 'node:worker_threads';
const { Worker } = require('node:worker_threads');

type Logger = {
  info(message: unknown, ...args: unknown[]): void;
  error(message: unknown, ...args: unknown[]): void;
};

type ApiWorkerOptions = {
  workerPath: string;
  workerData: Record<string, unknown>;
  logger: Logger;
  workerFactory?: typeof WorkerType;
  shutdownTimeoutMs?: number;
};

function startWorker({
  workerPath,
  workerData,
  logger,
  workerFactory = Worker,
  shutdownTimeoutMs = 5000,
}: ApiWorkerOptions) {
  const worker = new workerFactory(workerPath, { workerData });
  let stopped = false;
  let exited = false;

  worker.on('message', (message: unknown) => {
    logger.info({ message }, 'Worker message received');
  });
  worker.on('error', (error: unknown) => {
    logger.error({ err: error }, 'Worker error');
  });
  worker.on('exit', (code: number) => {
    exited = true;
    if (!stopped && code !== 0) {
      logger.error({ code }, 'Worker exited unexpectedly');
    }
  });

  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      if (exited) return;
      await new Promise<void>((resolve) => {
        const finish = () => resolve();
        const timer = setTimeout(() => {
          void worker.terminate().then(finish, finish);
        }, shutdownTimeoutMs);

        worker.once('exit', () => {
          clearTimeout(timer);
          finish();
        });
        worker.postMessage({ type: 'shutdown' });
      });
    },
  };
}

module.exports = { startWorker };
