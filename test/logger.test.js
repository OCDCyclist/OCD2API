const assert = require('node:assert/strict');
const test = require('node:test');
const { Writable } = require('node:stream');
const { createLogger } = require('../logging/logger');

function captureLogger(level = 'info') {
  const lines = [];
  const destination = new Writable({
    write(chunk, encoding, callback) {
      lines.push(JSON.parse(chunk.toString()));
      callback();
    },
  });
  return { lines, logger: createLogger(level, { base: null }, destination) };
}

test('logger serializes JSON and honors configured log levels', () => {
  const { lines, logger } = captureLogger('warn');

  logger.info('hidden');
  logger.warn({ riderId: 7 }, 'Visible warning');

  assert.deepEqual(lines, [{
    level: 40,
    time: lines[0].time,
    riderId: 7,
    msg: 'Visible warning',
  }]);
});

test('logger redacts credentials and tokens', () => {
  const { lines, logger } = captureLogger();

  logger.info({
    request: {
      headers: {
        authorization: 'Bearer secret',
        cookie: 'session=secret',
      },
    },
    password: 'password',
    accessToken: 'access',
    refreshToken: 'refresh',
    client_secret: 'client-secret',
  }, 'Sensitive data');

  assert.equal(lines[0].request.headers.authorization, '[REDACTED]');
  assert.equal(lines[0].request.headers.cookie, '[REDACTED]');
  assert.equal(lines[0].password, '[REDACTED]');
  assert.equal(lines[0].accessToken, '[REDACTED]');
  assert.equal(lines[0].refreshToken, '[REDACTED]');
  assert.equal(lines[0].client_secret, '[REDACTED]');
});
