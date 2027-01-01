import 'fastify';
import '@fastify/jwt';

type QueryResult<Row = Record<string, unknown>> = {
  rows: Row[];
  rowCount?: number | null;
};

type Queryable = {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<Row>>;
};

type PoolClient = Queryable & {
  on(event: 'notification' | 'error', listener: (message: any) => void): void;
  removeAllListeners(): void;
  release(error?: Error): void;
};

type RiderJobStatus = {
  active: boolean;
  categories: Array<{
    category: string;
    pending: number;
    running: number;
    retrying: number;
    total: number;
  }>;
  generatedAt: string;
  staleAfterMs: number;
};

declare module 'fastify' {
  interface FastifyContextConfig {
    openapi?: Record<string, unknown>;
  }

  interface FastifyInstance {
    pg: Queryable & {
      connect(): Promise<PoolClient>;
    };
    authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void>;
    riderJobEvents: {
      start(): void;
      subscribe(riderId: number, subscriber: (status: RiderJobStatus) => void): () => void;
      stop(): Promise<void>;
      refresh(riderId: number): Promise<void>;
    };
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { riderId: string | number; username?: string };
    user: {
      riderId: string | number;
      username?: string;
    };
  }
}
