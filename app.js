const fs = require('node:fs');
const path = require('node:path');
const fastifyFactory = require('fastify');
const { S3Client } = require('@aws-sdk/client-s3');
const { fastifyJwt } = require('@fastify/jwt');
const { getLogger } = require('./logging/logger');
const dbConnector = require('./db/db');
const registerRoutes = require('./routes');
const registerOpenApiRoute = require('./contracts/openapi-route');

const lifecycleModulePath = fs.existsSync(path.join(__dirname, 'app', 'lifecycle.ts'))
  ? './app/lifecycle.ts'
  : './app/lifecycle';
const configModulePath = fs.existsSync(path.join(__dirname, 'config', 'runtime.ts'))
  ? './config/runtime.ts'
  : './config/runtime';
const { loadRuntimeConfig } = require(configModulePath);
const riderJobEventsModulePath = fs.existsSync(path.join(__dirname, 'services', 'rider-job-events.ts'))
  ? './services/rider-job-events.ts'
  : './services/rider-job-events';
const { createRiderJobEventHub } = require(riderJobEventsModulePath);
const { startWorker } = require(lifecycleModulePath);
const backgroundJobsModulePath = fs.existsSync(path.join(__dirname, 'processing', 'backgroundJobs.ts'))
  ? './processing/backgroundJobs.ts'
  : './processing/backgroundJobs';
const {
  backgroundJobHandlers,
  startBackgroundJobQueue,
} = require(backgroundJobsModulePath);

function buildApp(options = {}) {
  const config = options.config ?? loadRuntimeConfig();
  const logger = options.logger ?? getLogger(config.logLevel);
  const fastify = fastifyFactory({
    loggerInstance: logger,
    disableRequestLogging: true,
  });

  fastify.decorate('s3Client', options.s3Client ?? new S3Client({
    region: config.spaces.region,
    endpoint: config.spaces.endpoint,
    credentials: {
      accessKeyId: config.spaces.accessKeyId,
      secretAccessKey: config.spaces.secretAccessKey,
    },
  }));

  fastify.register(require('@fastify/cors'), {
    origin: (origin, callback) => {
      if (!origin || config.allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Not allowed by CORS'), false);
    },
    credentials: false,
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
  fastify.register(require('@fastify/swagger'), require('./contracts/swagger-options'));
  fastify.register(fastifyJwt, { secret: config.jwtSecret });
  fastify.register(options.databasePlugin ?? dbConnector, {
    databaseConfig: config.database,
  });
  fastify.decorate('authenticate', async function authenticate(request) {
    await request.jwtVerify();
  });
  fastify.decorate('riderJobEvents', createRiderJobEventHub(fastify));

  registerRoutes(fastify);
  registerOpenApiRoute(fastify);
  return { fastify, config, logger: fastify.log };
}

async function start(options = {}) {
  const { fastify, config, logger } = buildApp(options);
  let stopBackgroundJobs = () => {};
  let stopWorker = async () => {};
  let closing = false;

  fastify.addHook('onClose', async () => {
    await fastify.riderJobEvents.stop();
    await stopBackgroundJobs();
    await stopWorker();
  });

  await fastify.listen({ port: config.port, host: config.host });
  fastify.riderJobEvents.start();
  logger.info({ host: config.host, port: config.port }, 'Server is running');

  const worker = startWorker({
    logger: fastify.log,
    workerData: { dbConfig: config.database },
    workerPath: path.resolve(__dirname, 'worker', 'worker.js'),
    workerFactory: options.workerFactory,
  });
  stopWorker = worker.stop;
  stopBackgroundJobs = startBackgroundJobQueue(
    fastify,
    backgroundJobHandlers,
    config.backgroundJobs.pollIntervalMs,
    {
      intervalMs: config.backgroundJobs.cleanupIntervalMs,
      completedRetentionDays: config.backgroundJobs.completedRetentionDays,
      deadLetterRetentionDays: config.backgroundJobs.deadLetterRetentionDays,
    },
    [
      {
        name: 'cummulatives-refresh',
        jobType: 'cummulatives.refresh',
        dedupeKey: 'scheduled:cummulatives-refresh',
        intervalMs: config.backgroundJobs.cummulativesIntervalMs,
        initialDelayMs: 0,
      },
      {
        name: 'missing-streams-sync',
        jobType: 'strava.missing-streams.sync',
        dedupeKey: 'scheduled:missing-streams-sync',
        intervalMs: config.backgroundJobs.missingStreamsIntervalMs,
      },
      {
        name: 'power-curves-refresh',
        jobType: 'strava.power-curves.refresh',
        dedupeKey: 'scheduled:power-curves-refresh',
        intervalMs: config.backgroundJobs.powerCurveIntervalMs,
      },
    ],
  );

  const close = async (signal) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'Shutdown requested');
    await fastify.close();
  };

  process.once('SIGINT', () => void close('SIGINT'));
  process.once('SIGTERM', () => void close('SIGTERM'));
  return fastify;
}

module.exports = { buildApp, start };

if (require.main === module) {
  start().catch((error) => {
    process.stderr.write(`Unable to start API: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
