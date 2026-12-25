# OCD2API
Node.js API for OCDCyclist website

Changes are proposed through pull requests before they reach the default branch.

## TypeScript and API contracts

Run `npm run typecheck` to check TypeScript sources, or `npm run build:ts` to emit a CommonJS-compatible build into `dist/`. JavaScript remains the runtime source; modules can be migrated incrementally.

Run `npm run contracts:generate` to regenerate `contracts/openapi.json` and its TypeScript definitions in `contracts/openapi.d.ts`. Routes with an explicit Fastify schema or a documentation-only `config.openapi` contract are included. CI verifies the committed generated files are current. The generated spec is also available from the running API at `/openapi.json`.

