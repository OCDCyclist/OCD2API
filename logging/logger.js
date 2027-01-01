const pino = require('pino');

let logger;

const redact = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'request.headers.authorization',
    'request.headers.cookie',
    'password',
    'oldPassword',
    'newPassword',
    'accessToken',
    'refreshToken',
    'stravaToken',
    'client_secret',
  ],
  censor: '[REDACTED]',
};

function createLogger(level = process.env.LOG_LEVEL ?? 'info', options = {}, destination) {
  return pino({
    level,
    redact,
    serializers: {
      req(request) {
        return {
          method: request.method,
          url: request.url,
          host: request.host,
          remoteAddress: request.ip,
        };
      },
      res(response) {
        return { statusCode: response.statusCode };
      },
      err: pino.stdSerializers.err,
    },
    ...options,
  }, destination);
}

function getLogger(level = process.env.LOG_LEVEL ?? 'info') {
  if (!logger) {
    logger = createLogger(level);
  }
  return logger;
}

function getFastifyLogger(fastify) {
  const fallback = getLogger();
  const source = fastify?.log;
  return Object.fromEntries(['fatal', 'error', 'warn', 'info', 'debug', 'trace'].map((level) => [
    level,
    typeof source?.[level] === 'function'
      ? source[level].bind(source)
      : fallback[level].bind(fallback),
  ]));
}

module.exports = { createLogger, getFastifyLogger, getLogger };
