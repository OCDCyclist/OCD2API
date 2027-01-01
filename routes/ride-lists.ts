import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const { DateTime } = require('luxon');
const fs = require('node:fs');
const path = require('node:path');
const rideServicePath = fs.existsSync(path.join(__dirname, '..', 'services', 'ride-service.ts'))
  ? '../services/ride-service.ts'
  : '../services/ride-service';
const {
  getRidesLastMonth,
  getRidesHistory,
  getRidesByDate,
  getRidesByYearMonth,
  getRidesByYearMonthDayOfMonth,
  getRidesByYearDOW,
  getRidesByDOMMonth,
  getRideById,
  getLookback,
  getRideMetricsById,
  getRideHRR,
  getRideMatchesById,
  getRidesByDateRange,
  getRideMetricsBinaryDetail,
  getRidesWithSimilarRoutes,
  getRidesWithSimilarEfforts,
  getRidesByYearTrainer,
} = require('../db/repository')('rides');
const { getSegmentEffortsByRideID } = require('../db/repository')('segments');
const {
  calculatePowerCurve,
  refreshPowerCurveForYear,
  calculateRideBoundingBoxForRideId,
  calculateRideBoundingBoxForYear,
  calculatFractalDimensionForRideId,
  calculateRideFractalDimensionForYear,
} = require('../db/repository')('calculations');
const {
  RideValidationError,
  createRide,
  exportRideCsv,
  queueRideMetricUpdate,
  queueRideMetricUpdateSafely,
  searchRides,
  updateRideAndQueue,
} = require(rideServicePath);


const { isValidYear, isValidDate } = require('../utility/general');
const { parseBoolean } = require('../utility/general');
const { rideDetailContract, rideListContract, rideMetricsContract } = require('../contracts/ride-schemas');
const {
  arrayContract,
  hrrProperties,
  idParams,
  matchProperties,
  rideSegmentEffortProperties,
} = require('../contracts/api-schemas');

type ErrorResponse = { error: string };

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

function routeId(value: string): number | null {
  const result = Number.parseInt(value, 10);
  return Number.isNaN(result) ? null : result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function rideListRoutes(fastify: FastifyInstance) {

  fastify.get('/ride/rides/lastmonth', {
    preValidation: [fastify.authenticate],
    config: { openapi: rideListContract({ operationId: 'getRidesLastMonth', summary: 'Get rides from the last month' }) },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getRidesLastMonth(fastify, riderId);
      request.log.debug({ count: result.length, riderId }, 'Rides retrieved');

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/rides/years', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesHistory',
        summary: 'Get rides from selected years',
        querystring: {
          type: 'object',
          required: ['years'],
          properties: { years: { type: 'string', description: 'Comma-separated four-digit years.' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { years } = request.query as { years?: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Validate that 'years' is a non-empty string
    if (!years) {
      return reply.status(400).send({ error: "Invalid or missing 'years' parameter" });
    }

   // Split the string into an array and parse each value into an integer
   const yearsArray = years.split(',').map((year: string) => parseInt(year.trim(), 10));

   if (!yearsArray.every(isValidYear)) {
     return reply.status(400).send({ error: "All 'years' values must be valid 4-digit years" });
   }

    try {
      const result = await getRidesHistory(fastify, id, yearsArray);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.post('/ride/rides/history',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { years } = request.body as { years?: unknown };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Validate input to ensure 'years' is an array of integers
    if (!Array.isArray(years) || !years.every(Number.isInteger)) {
      return reply.status(400).send({ error: 'Invalid year list. Must be an array of integers.' });
    }

    try {
      const result = await getRidesHistory(fastify, riderId, years);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/ridesByDate', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByDate',
        summary: 'Get rides on a date',
        querystring: {
          type: 'object',
          required: ['date'],
          properties: { date: { type: 'string', format: 'date' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { date } = request.query as { date: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Validate the datetime string (YYYY-MM-DD)
    const parsedDate = DateTime.fromFormat(date, 'yyyy-MM-dd');
    if (!parsedDate.isValid) {
      return reply.status(400).send({ error: 'Invalid date format (expected YYYY-MM-DD)' });
    }

    try {
      const result = await getRidesByDate(fastify, riderId, date);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/ridesByYearMonth', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByYearMonth',
        summary: 'Get rides in a year and month',
        querystring: {
          type: 'object',
          required: ['year', 'month'],
          properties: { year: { type: 'integer' }, month: { type: 'integer' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { year, month } = request.query as { year: string; month: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearValue = parseInt(year, 10);
    if (isNaN(yearValue)) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    const monthValue = parseInt(month, 10);
    if (isNaN(monthValue) || monthValue < 0 || monthValue > 12) {
      return reply.code(400).send({ error: 'Invalid or missing month' });
    }

    try {
      const result = await getRidesByYearMonth(fastify, id, yearValue, monthValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/ridesByYearMonthDOM', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByYearMonthDayOfMonth',
        summary: 'Get rides on a day of a year and month',
        querystring: {
          type: 'object',
          required: ['year', 'month', 'dom'],
          properties: {
            year: { type: 'integer' },
            month: { type: 'integer' },
            dom: { type: 'integer' },
          },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { year, month, dom } = request.query as { year: string; month: string; dom: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearValue = parseInt(year, 10);
    if (isNaN(yearValue)) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    const monthValue = parseInt(month, 10);
    if (isNaN(monthValue) || monthValue < 0 || monthValue > 12) {
      return reply.code(400).send({ error: 'Invalid or missing month' });
    }

    const domValue = parseInt(dom, 10);
    if (isNaN(domValue) || domValue < 0 || domValue > 31) {
      return reply.code(400).send({ error: 'Invalid or missing domValue' });
    }

    try {
      const result = await getRidesByYearMonthDayOfMonth(fastify, id, yearValue, monthValue, domValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error getRidesByYearMonthDayOfMonth:');
      return reply.code(500).send({ error: 'Database error getRidesByYearMonthDayOfMonth' });
    }
  });

  fastify.get('/ride/ridesByYearDOW', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByYearDOW',
        summary: 'Get rides by day of week in a year',
        querystring: {
          type: 'object',
          required: ['year', 'dow'],
          properties: { year: { type: 'integer' }, dow: { type: 'integer' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { year, dow } = request.query as { year: string; dow: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearValue = parseInt(year, 10);
    if (isNaN(yearValue)) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    const dowValue = parseInt(dow, 10);
    if (isNaN(dowValue) || dowValue < 0 || dowValue > 7) {
      return reply.code(400).send({ error: 'Invalid or missing dow (day of week: Sunday=0, All Days=7)' });
    }

    try {
      const result = await getRidesByYearDOW(fastify, id, yearValue, dowValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/getRidesByDOMMonth', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByDOMMonth',
        summary: 'Get rides by day of month across a month',
        querystring: {
          type: 'object',
          required: ['dom', 'month'],
          properties: { dom: { type: 'integer' }, month: { type: 'integer' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { dom, month } = request.query as { dom: string; month: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const domValue = parseInt(dom, 10);
    if (isNaN(domValue)) {
      return reply.code(400).send({ error: 'Invalid or missing dom (day of month)' });
    }

    const monthValue = parseInt(month, 10);
    if (isNaN(monthValue) || monthValue < 0 || monthValue > 12) {
      return reply.code(400).send({ error: 'Invalid or missing month' });
    }

    try {
      const result = await getRidesByDOMMonth(fastify, id, domValue, monthValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/getRidesByDateRange', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByDateRange',
        summary: 'Get rides within a date range',
        querystring: {
          type: 'object',
          required: ['startDate', 'endDate'],
          properties: {
            startDate: { type: 'string', format: 'date' },
            endDate: { type: 'string', format: 'date' },
          },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { startDate, endDate } = request.query as { startDate: string; endDate: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    if (!isValidDate(startDate)) {
      return reply.code(400).send({ error: 'Invalid or missing startDate' });
    }

    if (!isValidDate(endDate)) {
      return reply.code(400).send({ error: 'Invalid or missing endDate' });
    }

    try {
      const result = await getRidesByDateRange(fastify, id, startDate, endDate);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/ridesByYearTrainer', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByYearTrainer',
        summary: 'Get rides by year and trainer status',
        querystring: {
          type: 'object',
          required: ['year', 'trainer'],
          properties: { year: { type: 'integer' }, trainer: { type: 'string' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { year, trainer: trainerValue } = request.query as { year: string; trainer: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearValue = parseInt(year, 10);
    if (isNaN(yearValue)) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    const trainer = parseBoolean(trainerValue);

    try {
      const result = await getRidesByYearTrainer(fastify, id, yearValue, trainer);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });
}

module.exports = rideListRoutes;
