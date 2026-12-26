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
  release(): void;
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
