import type { FastifyInstance } from 'fastify';
const { Worker } = require('node:worker_threads');

type Logger = {
  info(message: unknown, ...args: unknown[]): void;
  error(message: unknown, ...args: unknown[]): void;
};

type PeriodicTask = {
  intervalMs: number;
  name: string;
  task(): Promise<void>;
};

type WorkerOptions = {
  workerPath: string;
  workerData: Record<string, unknown>;
  logger: Logger;
  workerFactory?: typeof Worker;
  shutdownTimeoutMs?: number;
};

function startPeriodicTasks(
  fastify: FastifyInstance,
  logger: Logger,
  tasks: PeriodicTask[],
) {
  const timers = tasks.map(({ intervalMs, name, task }) => {
    let running = false;
    return setInterval(() => {
      if (running) {
        logger.error({ task: name }, 'Skipping overlapping periodic task');
        return;
      }
      running = true;
      void task().catch((error: unknown) => {
        logger.error({ err: error, task: name }, 'Periodic task failed');
      }).finally(() => {
        running = false;
      });
    }, intervalMs);
  });

  return () => {
    for (const timer of timers) clearInterval(timer);
  };
}

function startWorker({
  workerPath,
  workerData,
  logger,
  workerFactory = Worker,
  shutdownTimeoutMs = 5000,
}: WorkerOptions) {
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

module.exports = { startPeriodicTasks, startWorker };
