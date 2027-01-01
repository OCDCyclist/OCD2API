import type { FastifyInstance, FastifyRequest } from 'fastify';
const fs = require('node:fs');
const path = require('node:path');

const riderJobEventsModulePath = fs.existsSync(path.join(__dirname, '..', 'services', 'rider-job-events.ts'))
  ? '../services/rider-job-events.ts'
  : '../services/rider-job-events';
const { STALE_AFTER_MS, formatSseEvent } = require(riderJobEventsModulePath);

function riderIdFromRequest(request: FastifyRequest): number | null {
  const riderId = Number.parseInt(String(request.user.riderId), 10);
  return Number.isInteger(riderId) && riderId > 0 ? riderId : null;
}

module.exports = async function riderJobEventsRoutes(fastify: FastifyInstance) {
  fastify.get('/rider/jobs/events', {
    preValidation: [fastify.authenticate],
    schema: {
      response: {
        400: {
          type: 'object',
          properties: { error: { type: 'string' } },
        },
        200: {
          description: 'Server-sent rider job status events',
          content: {
            'text/event-stream': {
              schema: { type: 'string' },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    const riderId = riderIdFromRequest(request);
    if (riderId === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    reply.hijack();
    reply.raw.statusCode = 200;
    reply.raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.setHeader('X-Accel-Buffering', 'no');
    reply.raw.flushHeaders();
    reply.raw.write(`retry: 5000\n\n`);

    let eventId = Date.now();
    const unsubscribe = fastify.riderJobEvents.subscribe(riderId, (status: unknown) => {
      if (!reply.raw.destroyed) {
        reply.raw.write(formatSseEvent('job-status', status, ++eventId));
      }
    });
    reply.raw.write(`: stale status after ${STALE_AFTER_MS}ms without a frame\n\n`);

    const heartbeat = setInterval(() => {
      if (!reply.raw.destroyed) reply.raw.write(': heartbeat\n\n');
    }, STALE_AFTER_MS / 3);
    heartbeat.unref?.();
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    request.raw.once('close', close);
    reply.raw.once('close', close);
  });
};
