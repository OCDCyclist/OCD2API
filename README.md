# OCD2API
Node.js API for OCDCyclist website

Changes are proposed through pull requests before they reach the default branch.

## TypeScript and API contracts

Run `npm run typecheck` to check TypeScript sources, or `npm run build:ts` to emit a CommonJS-compatible build into `dist/`. Modules can be migrated incrementally; the source runtime requires Node.js 22.18 or newer so migrated `.ts` route modules can be loaded without a separate TypeScript runtime loader. Route registration automatically selects compiled JavaScript when running from `dist/`.

`app.js` exposes a `buildApp` factory for tests and starts the server only when run as the entry point. Runtime startup validates production database, JWT, and Spaces configuration. Worker, scheduler, queue, database, and server cleanup are coordinated through Fastify's close lifecycle.

## Logging

The API emits structured JSON logs through one shared Pino logger. Set `LOG_LEVEL` to `fatal`, `error`, `warn`, `info`, `debug`, or `trace`; the default is `info`. Request handlers use child request loggers so request IDs and related context remain attached. Authorization headers, cookies, passwords, tokens, and client secrets are redacted centrally.

Database queries are organized by domain under `db/repositories/`; consumers import their domain repository directly. Tag, weight, dashboard, and reference repositories are typed in TypeScript.

Background operations use the PostgreSQL-backed `public.background_jobs` queue. Apply `db/migrations/20261227_background_jobs.sql`, then the hardening migration `db/migrations/20261227_background_jobs_hardening.sql`, before deploying queue consumers.

Apply `db/migrations/20261227_background_jobs_cleanup.sql` to enable configurable retention cleanup. Defaults retain completed jobs for 30 days and dead-letter jobs for 90 days. Override with `BACKGROUND_JOB_CLEANUP_INTERVAL_MS`, `BACKGROUND_JOB_COMPLETED_RETENTION_DAYS`, and `BACKGROUND_JOB_DEAD_LETTER_RETENTION_DAYS`.

Apply `db/migrations/20270101_scheduled_background_jobs.sql` to persist recurring work in PostgreSQL. Cummulative refresh, missing-stream synchronization, and power-curve refresh schedules are registered by the background queue at startup and deduplicated while pending, running, or retrying. Their intervals can be overridden with `BACKGROUND_JOB_CUMMULATIVES_INTERVAL_MS`, `BACKGROUND_JOB_MISSING_STREAMS_INTERVAL_MS`, and `BACKGROUND_JOB_POWER_CURVE_INTERVAL_MS`.

Apply `db/migrations/20270102_configured_background_riders.sql` to remove legacy riderless schedules. Set `BACKGROUND_JOB_AUTOMATED_RIDER_IDS` to a comma-separated list such as `1,7`; the default remains `1` for backward compatibility. Missing-stream and power-curve jobs are scheduled separately per configured rider so failures, retries, and UI status remain isolated.

Apply `db/migrations/20270101_rider_job_events.sql` to expose rider-scoped background activity. Authenticated clients can open `GET /rider/jobs/events` as an SSE stream and use the `job-status` event to show coarse `rides`, `segments`, `analytics`, or `profile` indicators. Each snapshot includes `staleAfterMs`; clients should clear an indicator if no fresh status arrives within that window. Browser clients must stream the response with `fetch` so they can send the normal Authorization header.

Run `npm run contracts:generate` to regenerate `contracts/openapi.json` and its TypeScript definitions in `contracts/openapi.d.ts`. Routes with an explicit Fastify schema or a documentation-only `config.openapi` contract are included. CI verifies the committed generated files are current. The generated spec is also available from the running API at `/openapi.json`.

