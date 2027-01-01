type RuntimeConfig = {
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  host: string;
  port: number;
  allowedOrigins: string[];
  jwtSecret: string;
  database: {
    user?: string;
    host?: string;
    database?: string;
    password?: string;
    port?: string | number;
    ssl: { rejectUnauthorized: boolean };
  };
  spaces: {
    region: string;
    endpoint: string;
    accessKeyId: string;
    secretAccessKey: string;
  };
  backgroundJobs: {
    pollIntervalMs: number;
    cleanupIntervalMs: number;
    completedRetentionDays: number;
    deadLetterRetentionDays: number;
    cummulativesIntervalMs: number;
    missingStreamsIntervalMs: number;
    powerCurveIntervalMs: number;
    automatedRiderIds: number[];
  };
};

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optionalNumber(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return number;
}

function logLevel(value: string | undefined): RuntimeConfig['logLevel'] {
  const normalized = value ?? 'info';
  if (!['fatal', 'error', 'warn', 'info', 'debug', 'trace'].includes(normalized)) {
    throw new Error('LOG_LEVEL must be fatal, error, warn, info, debug, or trace');
  }
  return normalized as RuntimeConfig['logLevel'];
}

function positiveIntegerList(
  value: string | undefined,
  fallback: number[],
  name: string,
): number[] {
  if (value === undefined || value.trim() === '') return fallback;
  const values = value.split(',').map((entry) => Number(entry.trim()));
  if (values.some((entry) => !Number.isInteger(entry) || entry <= 0)) {
    throw new Error(`${name} must be a comma-separated list of positive integers`);
  }
  return [...new Set(values)];
}

function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  if (env.NODE_ENV !== 'production') {
    require('dotenv').config();
  }

  const port = optionalNumber(env.PORT, 8080, 'PORT');
  const jwtSecret = required(env, 'JWT_SECRET');

  if (env.NODE_ENV === 'production') {
    for (const name of [
      'OCD_DB_USER',
      'OCD_DB_HOST',
      'OCD_DB_NAME',
      'OCD_DB_PASSWORD',
      'DO_SPACES_KEY',
      'DO_SPACES_SECRET',
    ]) {
      required(env, name);
    }
  }

  return {
    logLevel: logLevel(env.LOG_LEVEL),
    host: env.HOST ?? '0.0.0.0',
    port,
    allowedOrigins: env.ALLOWED_ORIGINS
      ? env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
      : [
          'http://localhost:5173',
          'https://ocdui-y787t.ondigitalocean.app',
        ],
    jwtSecret,
    database: {
      user: env.OCD_DB_USER,
      host: env.OCD_DB_HOST,
      database: env.OCD_DB_NAME,
      password: env.OCD_DB_PASSWORD,
      port: env.OCD_DB_PORT,
      ssl: { rejectUnauthorized: false },
    },
    spaces: {
      region: 'us-east-1',
      endpoint: 'https://sfo2.digitaloceanspaces.com',
      accessKeyId: env.DO_SPACES_KEY ?? '',
      secretAccessKey: env.DO_SPACES_SECRET ?? '',
    },
    backgroundJobs: {
      pollIntervalMs: optionalNumber(
        env.BACKGROUND_JOB_POLL_INTERVAL_MS,
        15_000,
        'BACKGROUND_JOB_POLL_INTERVAL_MS',
      ),
      cleanupIntervalMs: optionalNumber(
        env.BACKGROUND_JOB_CLEANUP_INTERVAL_MS,
        24 * 60 * 60 * 1000,
        'BACKGROUND_JOB_CLEANUP_INTERVAL_MS',
      ),
      completedRetentionDays: optionalNumber(
        env.BACKGROUND_JOB_COMPLETED_RETENTION_DAYS,
        30,
        'BACKGROUND_JOB_COMPLETED_RETENTION_DAYS',
      ),
      deadLetterRetentionDays: optionalNumber(
        env.BACKGROUND_JOB_DEAD_LETTER_RETENTION_DAYS,
        90,
        'BACKGROUND_JOB_DEAD_LETTER_RETENTION_DAYS',
      ),
      cummulativesIntervalMs: optionalNumber(
        env.BACKGROUND_JOB_CUMMULATIVES_INTERVAL_MS,
        30_000,
        'BACKGROUND_JOB_CUMMULATIVES_INTERVAL_MS',
      ),
      missingStreamsIntervalMs: optionalNumber(
        env.BACKGROUND_JOB_MISSING_STREAMS_INTERVAL_MS,
        21 * 60 * 1000,
        'BACKGROUND_JOB_MISSING_STREAMS_INTERVAL_MS',
      ),
      powerCurveIntervalMs: optionalNumber(
        env.BACKGROUND_JOB_POWER_CURVE_INTERVAL_MS,
        61 * 60 * 1000,
        'BACKGROUND_JOB_POWER_CURVE_INTERVAL_MS',
      ),
      automatedRiderIds: positiveIntegerList(
        env.BACKGROUND_JOB_AUTOMATED_RIDER_IDS,
        [1],
        'BACKGROUND_JOB_AUTOMATED_RIDER_IDS',
      ),
    },
  };
}

module.exports = { loadRuntimeConfig };
