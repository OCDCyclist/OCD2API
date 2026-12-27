# OCD2API
Node.js API for OCDCyclist website

Changes are proposed through pull requests before they reach the default branch.

## TypeScript and API contracts

Run `npm run typecheck` to check TypeScript sources, or `npm run build:ts` to emit a CommonJS-compatible build into `dist/`. Modules can be migrated incrementally; the source runtime requires Node.js 22.18 or newer so migrated `.ts` route modules can be loaded without a separate TypeScript runtime loader. Route registration automatically selects compiled JavaScript when running from `dist/`.

`app.js` exposes a `buildApp` factory for tests and starts the server only when run as the entry point. Runtime startup validates production database, JWT, and Spaces configuration. Worker, scheduler, queue, database, and server cleanup are coordinated through Fastify's close lifecycle.

Database queries are organized by domain under `db/repositories/`. `db/dbQueries.js` remains a compatibility barrel for existing imports while query implementations live in ride, segment, cluster, trend, weight, dashboard, reference, calculation, and cumulative-maintenance modules. Tag queries are fully typed in `db/dbTagQueries.ts`.

Run `npm run contracts:generate` to regenerate `contracts/openapi.json` and its TypeScript definitions in `contracts/openapi.d.ts`. Routes with an explicit Fastify schema or a documentation-only `config.openapi` contract are included. CI verifies the committed generated files are current. The generated spec is also available from the running API at `/openapi.json`.

