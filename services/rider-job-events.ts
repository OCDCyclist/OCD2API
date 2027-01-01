import type { FastifyInstance } from 'fastify';

type JobCategorySummary = {
  category: string;
  pending: number;
  running: number;
  retrying: number;
  total: number;
};

type RiderJobStatus = {
  active: boolean;
  categories: JobCategorySummary[];
  generatedAt: string;
  staleAfterMs: number;
};

type Subscriber = (status: RiderJobStatus) => void;
type ListenerClient = {
  query(sql: string): Promise<unknown>;
  on(event: 'notification' | 'error', listener: (message: any) => void): void;
  removeAllListeners(): void;
  release(error?: Error): void;
};

const CHANNEL = 'ocd_rider_job_changes';
const REFRESH_INTERVAL_MS = 15_000;
const RECONNECT_INTERVAL_MS = 5_000;
const STALE_AFTER_MS = 45_000;

async function getRiderJobStatus(
  fastify: FastifyInstance,
  riderId: number,
): Promise<RiderJobStatus> {
  const { rows } = await fastify.pg.query<{
    category: string;
    pending: number | string;
    running: number | string;
    retrying: number | string;
    total: number | string;
  }>(
    `SELECT
       category,
       COUNT(*) FILTER (WHERE status = 'pending') AS pending,
       COUNT(*) FILTER (WHERE status = 'running') AS running,
       COUNT(*) FILTER (WHERE status = 'failed' AND next_attempt_at > CURRENT_TIMESTAMP) AS retrying,
       COUNT(*) AS total
     FROM public.background_jobs
     WHERE rider_id = $1
       AND status IN ('pending', 'running', 'failed')
     GROUP BY category
     ORDER BY category`,
    [riderId],
  );
  const categories = rows.map((row) => ({
    category: row.category,
    pending: Number(row.pending),
    running: Number(row.running),
    retrying: Number(row.retrying),
    total: Number(row.total),
  }));
  return {
    active: categories.some((category) => category.total > 0),
    categories,
    generatedAt: new Date().toISOString(),
    staleAfterMs: STALE_AFTER_MS,
  };
}

function formatSseEvent(event: string, data: unknown, id?: number): string {
  return [
    id === undefined ? null : `id: ${id}`,
    `event: ${event}`,
    `data: ${JSON.stringify(data)}`,
    '',
    '',
  ].filter((line) => line !== null).join('\n');
}

function createRiderJobEventHub(fastify: FastifyInstance) {
  const subscribers = new Map<number, Set<Subscriber>>();
  const refreshes = new Map<number, Promise<void>>();
  let client: ListenerClient | null = null;
  let refreshTimer: NodeJS.Timeout | null = null;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let stopped = false;

  const refresh = async (riderId: number) => {
    if (refreshes.has(riderId)) return refreshes.get(riderId);
    const refreshPromise = (async () => {
      const status = await getRiderJobStatus(fastify, riderId);
      for (const subscriber of subscribers.get(riderId) ?? []) {
        subscriber(status);
      }
    })().catch((error) => {
      fastify.log.error({ err: error, riderId }, 'Unable to refresh rider job status');
    }).finally(() => {
      refreshes.delete(riderId);
    });
    refreshes.set(riderId, refreshPromise);
    return refreshPromise;
  };

  const refreshAll = async () => {
    await Promise.all([...subscribers.keys()].map(refresh));
  };

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, RECONNECT_INTERVAL_MS);
    reconnectTimer.unref?.();
  };

  const connect = async () => {
    if (stopped) return;
    try {
      const pool = fastify.pg as unknown as { connect(): Promise<ListenerClient> };
      const nextClient = await pool.connect();
      if (stopped) {
        nextClient.release();
        return;
      }
      client = nextClient;
      nextClient.on('notification', (message) => {
        try {
          const payload = JSON.parse(String(message.payload ?? '{}'));
          const riderId = Number(payload.riderId);
          if (Number.isInteger(riderId) && subscribers.has(riderId)) {
            void refresh(riderId);
          }
        } catch (error) {
          fastify.log.error({ err: error }, 'Invalid rider job notification payload');
        }
      });
      nextClient.on('error', (error) => {
        fastify.log.error({ err: error }, 'Rider job notification listener failed');
        nextClient.removeAllListeners();
        nextClient.release(error);
        if (client === nextClient) client = null;
        scheduleReconnect();
      });
      await nextClient.query(`LISTEN ${CHANNEL}`);
      fastify.log.info({ channel: CHANNEL }, 'Rider job notification listener ready');
    } catch (error) {
      fastify.log.error({ err: error }, 'Unable to start rider job notification listener');
      scheduleReconnect();
    }
  };

  return {
    start() {
      stopped = false;
      void connect();
      refreshTimer = setInterval(() => void refreshAll(), REFRESH_INTERVAL_MS);
      refreshTimer.unref?.();
    },
    subscribe(riderId: number, subscriber: Subscriber) {
      const riderSubscribers = subscribers.get(riderId) ?? new Set<Subscriber>();
      riderSubscribers.add(subscriber);
      subscribers.set(riderId, riderSubscribers);
      void refresh(riderId);
      return () => {
        riderSubscribers.delete(subscriber);
        if (riderSubscribers.size === 0) subscribers.delete(riderId);
      };
    },
    async stop() {
      stopped = true;
      if (refreshTimer) clearInterval(refreshTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (client) {
        client.removeAllListeners();
        client.release();
        client = null;
      }
      await Promise.all(refreshes.values());
      subscribers.clear();
    },
    refresh,
  };
}

module.exports = {
  STALE_AFTER_MS,
  createRiderJobEventHub,
  formatSseEvent,
  getRiderJobStatus,
};
