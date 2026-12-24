# Repository guidance

## Project and architecture

- OCD2API is a Node.js API for the OCDCyclist website. It uses CommonJS modules and Fastify.
- `app.js` is the application entry point: it configures Fastify, registers CORS/JWT/database plugins and the route modules under `routes/`, decorates the server with shared services, and starts listening on port 8080.
- Database setup is centralized in `db/db.js` and PostgreSQL is used. Route modules are registered by the app; follow the existing Fastify plugin pattern when changing routes or adding one.
- `app.js` also starts a worker thread and schedules periodic processing checks. Keep worker startup/shutdown and scheduled-task cleanup consistent with the app lifecycle.
- The app exposes a shared S3 client for DigitalOcean Spaces. Runtime configuration includes PostgreSQL (`OCD_DB_*`), JWT (`JWT_SECRET`), and Spaces (`DO_SPACES_KEY`, `DO_SPACES_SECRET`) environment variables. Local development loads `.env` outside production.

## Commands

- Start the API: `npm start`
- Tests: `npm test` runs the Node.js test suite with `node --test`; tests are in `test/`.
- No build or lint scripts are defined in `package.json`.
- No build or lint scripts are defined in `package.json`.
