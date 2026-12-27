const fs = require('node:fs');
const path = require('node:path');
const winston = require('winston');
const fastifyFactory = require('fastify');
const { S3Client } = require('@aws-sdk/client-s3');
const { fastifyJwt } = require('@fastify/jwt');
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
const {
  startPeriodicTasks,
  startWorker,
} = require(lifecycleModulePath);
const { startCummulativesQueue } = require('./processing/cummulativesQueue');
const backgroundJobsModulePath = fs.existsSync(path.join(__dirname, 'processing', 'backgroundJobs.ts'))
  ? './processing/backgroundJobs.ts'
  : './processing/backgroundJobs';
const {
  backgroundJobHandlers,
  startBackgroundJobQueue,
} = require(backgroundJobsModulePath);
const { updateMissingStreams, updatePowerCurve } = require('./processing/automatedChecks');

function createLogger() {
  return winston.createLogger({
    level: 'info',
    format: winston.format.json(),
    transports: [
      new winston.transports.File({ filename: './logs/ocdapi.log' }),
    ],
  });
}

function buildApp(options = {}) {
  const config = options.config ?? loadRuntimeConfig();
  const logger = options.logger ?? createLogger();
  const fastify = fastifyFactory({
    logger: {
      level: 'warn',
      disableRequestLogging: true,
      stream: { write: (message) => logger.info(message.trim()) },
    },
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

  registerRoutes(fastify);
  registerOpenApiRoute(fastify);
  return { fastify, config, logger };
}

async function start(options = {}) {
  const { fastify, config, logger } = buildApp(options);
  let stopQueue = () => {};
  let stopBackgroundJobs = () => {};
  let stopTasks = () => {};
  let stopWorker = async () => {};
  let closing = false;

  fastify.addHook('onClose', async () => {
    stopQueue();
    await stopBackgroundJobs();
    stopTasks();
    await stopWorker();
  });

  await fastify.listen({ port: config.port, host: config.host });
  logger.info(`Server is running on http://${config.host}:${config.port}`);

  const worker = startWorker({
    logger: fastify.log,
    workerData: { dbConfig: config.database },
    workerPath: path.resolve(__dirname, 'worker', 'worker.js'),
    workerFactory: options.workerFactory,
  });
  stopWorker = worker.stop;
  stopQueue = startCummulativesQueue(fastify);
  stopBackgroundJobs = startBackgroundJobQueue(
    fastify,
    backgroundJobHandlers,
    config.backgroundJobs.pollIntervalMs,
    {
      intervalMs: config.backgroundJobs.cleanupIntervalMs,
      completedRetentionDays: config.backgroundJobs.completedRetentionDays,
      deadLetterRetentionDays: config.backgroundJobs.deadLetterRetentionDays,
    },
  );
  stopTasks = startPeriodicTasks(fastify, fastify.log, [
    {
      intervalMs: config.taskIntervals.missingStreamsMs,
      task: () => updateMissingStreams(fastify),
      name: 'missing stream updates',
    },
    {
      intervalMs: config.taskIntervals.powerCurveMs,
      task: () => updatePowerCurve(fastify),
      name: 'power curve updates',
    },
  ]);

  const close = async (signal) => {
    if (closing) return;
    closing = true;
    logger.info(`${signal} received. Shutting down...`);
    await fastify.close();
  };

  process.once('SIGINT', () => void close('SIGINT'));
  process.once('SIGTERM', () => void close('SIGTERM'));
  return fastify;
}

module.exports = { buildApp, start };

if (require.main === module) {
  start().catch((error) => {
    console.error('Unable to start API', error);
    process.exitCode = 1;
  });
}
