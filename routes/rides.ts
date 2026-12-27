const xss = require("xss");
const { DateTime } = require('luxon');
const { Parser } = require('json2csv');
const {
  getRidesLastMonth,
  getRidesHistory,
  getRidesByDate,
  getRidesByYearMonth,
  getRidesByYearMonthDayOfMonth,
  getRidesByYearDOW,
  getRidesByDOMMonth,
  getRideById,
  getRidesSearch,
  getLookback,
  updateRide,
  getRideMetricsById,
  getRideHRR,
  getRideMatchesById,
  getRidesByDateRange,
  getRideMetricsBinaryDetail,
  rideDetailData,
  getRidesWithSimilarRoutes,
  getRidesWithSimilarEfforts,
  getRidesByYearTrainer,
} = require('../db/repositories/rides');
const { getSegmentEffortsByRideID } = require('../db/repositories/segments');
const {
  calculatePowerCurve,
  refreshPowerCurveForYear,
  calculateRideBoundingBoxForRideId,
  calculateRideBoundingBoxForYear,
  calculatFractalDimensionForRideId,
  calculateRideFractalDimensionForYear,
} = require('../db/repositories/calculations');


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

async function ridesRoutes(fastify: FastifyInstance) {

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
      request.log.warn(`rides retrieved: ${result.length}`);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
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
      console.error('Database error:', err);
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
      console.error('Database error:', err);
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
      console.error('Database error:', err);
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
      console.error('Database error:', err);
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
      console.error('Database error getRidesByYearMonthDayOfMonth:', err);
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
      console.error('Database error:', err);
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
      console.error('Database error:', err);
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
      console.error('Database error:', err);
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
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });


  fastify.get('/ride/:rideid', {
    preValidation: [fastify.authenticate],
    schema: {
      tags: ['rides'],
      operationId: 'getRideById',
      summary: 'Get ride details',
      security: [{ bearerAuth: [] }],
    },
    config: { openapi: rideDetailContract },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getRideById(fastify, riderId, rideid);
      return reply.code(200).send(result);

    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/segments/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRideSegmentEfforts',
        summary: 'Get segment efforts for a ride',
        tag: 'rides',
        params: idParams('rideid'),
        properties: rideSegmentEffortProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidToUse = parseInt(rideid, 10);
    if (isNaN(rideidToUse)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getSegmentEffortsByRideID(fastify, id, rideidToUse);
      return reply.code(200).send(result);

    } catch (err) {
      console.error('Database error getSegmentEffortsByRideID:', err);
      return reply.code(500).send({ error: 'Database error getSegmentEffortsByRideID' });
    }
  });

  fastify.get('/ride/lookback',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getLookback(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/metrics/:rideid', {
    preValidation: [fastify.authenticate],
    schema: {
      tags: ['rides'],
      operationId: 'getRideMetricsById',
      summary: 'Get ride metrics',
      security: [{ bearerAuth: [] }],
    },
    config: { openapi: rideMetricsContract },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRideMetricsById(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      console.error('Database error retrieving ride metrics:', err);
      return reply.code(500).send({ error: 'Database error retrieving ride metrics' });
    }
  });

  fastify.get('/ride/matches/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRideMatches',
        summary: 'Get power matches for a ride',
        tag: 'rides',
        params: idParams('rideid'),
        properties: matchProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRideMatchesById(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      console.error('Database error retrieving ride getRideMatchesById:', err);
      return reply.code(500).send({ error: 'Database error retrieving ride getRideMatchesById' });
    }
  });

  fastify.get('/ride/hrr/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRideHrr',
        summary: 'Get heart-rate recovery metrics for a ride',
        tag: 'rides',
        params: idParams('rideid'),
        properties: hrrProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRideHRR(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      console.error('Database error retrieving ride hrr data:', err);
      return reply.code(500).send({ error: 'Database error retrieving ride hrr data' });
    }
  });


  fastify.post('/ride/addRide', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: {
        tags: ['rides'],
        operationId: 'addRide',
        summary: 'Add a ride',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          additionalProperties: false,
          required: [
            'date', 'distance', 'speedAvg', 'speedMax', 'cadence', 'hrAvg',
            'hrMax', 'powerAvg', 'powerMax', 'elevationGain', 'elapsedTime',
            'powerNormalized', 'trainer',
          ],
          properties: {
            date: { type: 'string' },
            distance: { type: 'number', minimum: 0 },
            speedAvg: { type: 'number', minimum: 0 },
            speedMax: { type: 'number', minimum: 0 },
            cadence: { type: 'number', minimum: 0 },
            hrAvg: { type: 'number', minimum: 0 },
            hrMax: { type: 'number', minimum: 0 },
            title: { type: 'string' },
            powerAvg: { type: 'number', minimum: 0 },
            powerMax: { type: 'number', minimum: 0 },
            bikeID: { type: 'integer' },
            stravaID: { type: 'integer' },
            comment: { type: 'string' },
            elevationGain: { type: 'number', minimum: 0 },
            elapsedTime: { type: 'string', pattern: '^\\d{2}:\\d{2}:\\d{2}$' },
            powerNormalized: { type: 'number', minimum: 0 },
            trainer: { type: 'integer', enum: [0, 1] },
          },
        },
        response: {
          201: {
            type: 'object',
            additionalProperties: true,
            required: [
              'rideid', 'riderid', 'date', 'distance', 'speedavg', 'speedmax',
              'cadence', 'hravg', 'hrmax', 'title', 'poweravg', 'powermax',
              'bikeid', 'stravaid', 'comment', 'elevationgain', 'elapsedtime',
              'powernormalized', 'trainer',
            ],
            properties: {
              rideid: { type: 'integer' },
              riderid: { type: 'integer' },
              date: { type: 'string' },
              distance: { type: 'number' },
              speedavg: { type: 'number' },
              speedmax: { type: 'number' },
              cadence: { type: 'number' },
              hravg: { type: 'number' },
              hrmax: { type: 'number' },
              title: { type: 'string' },
              poweravg: { type: 'number' },
              powermax: { type: 'number' },
              bikeid: { type: 'integer', nullable: true },
              stravaid: { type: 'integer', nullable: true },
              comment: { type: 'string', nullable: true },
              elevationgain: { type: 'number' },
              elapsedtime: { type: 'number' },
              powernormalized: { type: 'number' },
              trainer: { type: 'integer' },
            },
          },
          400: { type: 'object', properties: { error: { type: 'string' } } },
          500: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const {
      date,
      distance,
      speedAvg,
      speedMax,
      cadence,
      hrAvg,
      hrMax,
      title,
      powerAvg,
      powerMax,
      bikeID,
      stravaID,
      comment,
      elevationGain,
      elapsedTime,
      powerNormalized,
      trainer,
    } = request.body as operations['addRide']['requestBody']['content']['application/json'];

    // Utility to convert elapsed time (hh:mm:ss) to seconds
    const convertElapsedTime = (timeString: string) => {
      if (typeof timeString !== 'string' || !/^\d{2}:\d{2}:\d{2}$/.test(timeString)) {
        throw new TypeError('elapsedTime must use hh:mm:ss format');
      }
      const [hours, minutes, seconds] = timeString.split(':').map(Number);
      if (minutes > 59 || seconds > 59) {
        throw new TypeError('elapsedTime minutes and seconds must be below 60');
      }
      return hours * 3600 + minutes * 60 + seconds;
    };

    // Input validation
    if (
      !date ||
      distance == null || speedAvg == null || speedMax == null ||
      cadence == null || hrAvg == null || hrMax == null ||
      powerAvg == null || powerMax == null ||
      elevationGain == null || elapsedTime == null ||
      powerNormalized == null || trainer == null
    ) {
      return reply.status(400).send({ error: 'Missing one or more required fields' });
    }

    // Validate the datetime string (YYYY-MM-DD HH:MM:SS)
    const parsedDate = DateTime.fromFormat(date, 'yyyy-MM-dd HH:mm:ss');
    if (!parsedDate.isValid) {
      return reply.status(400).send({ error: 'Invalid date format (expected YYYY-MM-DD HH:MM:SS)' });
    }

    // Convert to ISO format for PostgreSQL
    const isoDate = parsedDate.toISO();

    // Validate numerical fields
    const numericFields = { distance, speedAvg, speedMax, cadence, hrAvg, hrMax, powerAvg, powerMax, elevationGain, powerNormalized };
    for (const [field, value] of Object.entries(numericFields)) {
      if (value < 0 || isNaN(value)) {
          return reply.status(400).send({ error: `Invalid value for numeric ${field}` });
      }
    }

    // Validate trainer (boolean type)
    if (![0, 1].includes(trainer)) {
      return reply.status(400).send({ error: 'Invalid value for trainer (should be 0 or 1)' });
    }

    // Sanitize string fields to protect against XSS
    const sanitizedTitle = xss(title);
    const sanitizedComment = xss(comment);

    // Convert elapsedTime from hh:mm:ss to seconds
    let elapsedTimeInSeconds;
    try {
      elapsedTimeInSeconds = convertElapsedTime(elapsedTime);
    } catch (error) {
      return reply.status(400).send({ error: 'Invalid elapsedTime format (expected hh:mm:ss)' });
    }

    try {
      // SQL query to insert new ride
      const query = `
          INSERT INTO rides (
              date, distance, speedavg, speedmax, cadence, hravg, hrmax, title,
              poweravg, powermax, bikeid, stravaid, comment, elevationgain, elapsedtime,
              powernormalized, trainer, riderid
          ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
          ) RETURNING rideid, riderid, date, distance, speedavg, speedmax, cadence, hravg, hrmax, title,
              poweravg, powermax, bikeid, stravaid, comment, elevationgain, elapsedtime,
              powernormalized, trainer;
      `;

      // Execute the query with parameterized values
      const values = [
          isoDate, distance, speedAvg, speedMax, cadence, hrAvg, hrMax, sanitizedTitle,
          powerAvg, powerMax, bikeID, stravaID, sanitizedComment, elevationGain,
          elapsedTimeInSeconds, powerNormalized, trainer, riderId
      ];

      const result = await fastify.pg.query(query, values);
      const insertedRide = result.rows[0];

      // Return the newly inserted ride data
      reply.status(201).send(insertedRide);

      // After successfully inserting the new ride, update cummulatives
      setImmediate(async () => {
        try {
          const updaterideMetrics = 'CALL public.updateAllRiderMetrics($1)';
          await fastify.pg.query(updaterideMetrics, [riderId]);
        } catch (updateError) {
          console.error('Error updating ride metrics', updateError);
          // More error handling later.
        }
    });
    } catch (error) {
        console.error('Error inserting new ride:', error);
        reply.status(500).send({ error: 'An error occurred while inserting the ride' });
    }
  });

  fastify.get('/ride/updateMetrics', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user; // Extracted from the JWT after authentication

    try {

      reply.status(200).send({status: true, message: "Metric update request received.  It may take up to 30 seconds to complete"});

      // Update all rider metrics after modification
      setImmediate(async () => {
        try {
          const updateRideMetrics = 'CALL public.updateAllRiderMetrics($1)';
          await fastify.pg.query(updateRideMetrics, [riderId]);
        } catch (updateError) {
          console.error('Error updating ride metrics', updateError);
        }
      });
    } catch (error) {
      console.error('Error updating rider:', error);
      reply.status(500).send({ error: 'An error occurred while updating rider metrics' });
    }
  });

  fastify.post('/ride/:rideid/update', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: {
        tags: ['rides'],
        operationId: 'updateRide',
        summary: 'Update ride fields',
        security: [{ bearerAuth: [] }],
        params: idParams('rideid'),
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            date: { type: 'string' },
            distance: { type: ['number', 'string'] },
            speedavg: { type: ['number', 'string'] },
            speedmax: { type: ['number', 'string'] },
            cadence: { type: ['number', 'string'] },
            hravg: { type: ['number', 'string'] },
            hrmax: { type: ['number', 'string'] },
            title: { type: 'string' },
            poweravg: { type: ['number', 'string'] },
            powermax: { type: ['number', 'string'] },
            bikeid: { type: ['integer', 'string'] },
            stravaid: { type: ['integer', 'string'] },
            comment: { type: 'string' },
            elevationgain: { type: ['number', 'string'] },
            elevationloss: { type: ['number', 'string'] },
            elapsedtime: { type: ['number', 'string'] },
            powernormalized: { type: ['number', 'string'] },
            trainer: { type: ['integer', 'string'] },
            tss: { type: ['number', 'string'] },
            intensityfactor: { type: ['number', 'string'] },
          },
        },
        response: {
          200: { ...rideDetailContract.response[200].oneOf[0] },
          500: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };
    const updates = request.body as operations['updateRide']['requestBody']['content']['application/json'];

    try {
      const result = await updateRide(fastify, riderId, rideid, updates);

      reply.status(200).send(result);

      // Update all rider metrics after modification
      setImmediate(async () => {
        try {
          const updateRideMetrics = 'CALL public.updateAllRiderMetrics($1)';
          await fastify.pg.query(updateRideMetrics, [riderId]);
        } catch (updateError) {
          console.error('Error updating ride metrics', updateError);
        }
      });
    } catch (error) {
      console.error('Error updating ride:', error);
      reply.status(500).send({ error: 'An error occurred while updating the ride' });
    }
  });

  fastify.post('/ride/search',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Validate and extract input parameters
    const {
      startDate,
      endDate,
      minDistance,
      maxDistance,
      minSpeed,
      maxSpeed,
      minHrAvg,
      maxHrAvg,
      minElevation,
      maxElevation,
      minElapsedTime,
      maxElapsedTime,
      minPowerNormalized,
      maxPowerNormalized,
      minWeightKg,
      maxWeightKg,
      keyword,
    } = request.body as Record<string, string | number | undefined>;

    const filterParams = [
      startDate || null,
      endDate || null,
      minDistance || null,
      maxDistance || null,
      minSpeed || null,
      maxSpeed || null,
      minHrAvg || null,
      maxHrAvg || null,
      minElevation || null,
      maxElevation || null,
      minElapsedTime || null,
      maxElapsedTime || null,
      minPowerNormalized || null,
      maxPowerNormalized || null,
      minWeightKg || null,
      maxWeightKg || null,
      keyword || null,
    ];

    try {
      const result = await getRidesSearch(fastify, riderId, filterParams);

      reply.status(200).send(result);

    } catch (error) {
      console.error('Error searching for rides:', error);
      reply.status(500).send({ error: 'An error occurred while searching for rides' });
    }
  });

  fastify.get('/ride/metricsbinary/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRideMetricsBinaryDetail(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      console.error('Database error retrieving ride metrics binary:', err);
      return reply.code(500).send({ error: 'Database error retrieving ride metrics binary' });
    }
  });

  fastify.get('/ride/powercurve/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await calculatePowerCurve(fastify, riderId, rideidValid);
      return reply.code(200).send({updates: result});
    } catch (err) {
      console.error('Database error calculating ride power curve:', err);
      return reply.code(500).send({ error: 'Database error calculating ride power curve' });
    }
  });

  fastify.get('/ride/powercurve/refresh/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await refreshPowerCurveForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      console.error(`Database error refreshing ride power curve for year: ${yearToRefresh}:`, err);
      return reply.code(500).send({ error: `Database error refreshing ride power curve for year: ${yearToRefresh}:` });
    }
  });

  fastify.get('/ride/powercurve/calculate/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await refreshPowerCurveForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      console.error(`Database error refreshing ride power curve for year: ${yearToRefresh}:`, err);
      return reply.code(500).send({ error: `Database error refreshing ride power curve for year: ${yearToRefresh}:` });
    }
  });

  fastify.get('/ride/download/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const csvData = await rideDetailData(fastify, riderId, rideidValid);
      const parser = new Parser({ delimiter: ',', header: true });
      const csv = parser.parse(csvData);

      // Set headers for download
      reply.header('Content-Type', 'text/csv');
      reply.header('Content-Disposition', `attachment; filename=ride_${rideidValid}.csv`);
      return reply.send(csv);
    } catch (err) {
      console.error('Database error retrieving ride detail data', err);
      return reply.code(500).send({ error: 'Database error retrieving ride detail data' });
    }
  });

  fastify.get('/ride/boundingbox/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await calculateRideBoundingBoxForRideId(fastify, riderId, rideidValid);
      return reply.code(200).send({updates: result});
    } catch (err) {
      console.error('Database error calculating ride bounding box:', err);
      return reply.code(500).send({ error: 'Database error calculating ride bounding box' });
    }
  });

  fastify.get('/ride/boundingbox/calculate/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await calculateRideBoundingBoxForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      console.error(`Database error updating ride bounding box for year: ${yearToRefresh}:`, err);
      return reply.code(500).send({ error: `${errorMessage(err)}` });
    }
  });

  fastify.get('/ride/fractalDimension/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await calculatFractalDimensionForRideId(fastify, riderId, rideidValid);
      return reply.code(200).send({updates: result});
    } catch (err) {
      console.error('Database error calculating ride fractal dimension:', err);
      return reply.code(500).send({ error: 'Database error calculating ride fractal dimension' });
    }
  });

  fastify.get('/ride/fractalDimension/calculate/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await calculateRideFractalDimensionForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      console.error(`Database error updating ride bounding box for year: ${yearToRefresh}:`, err);
      return reply.code(500).send({ error: `${errorMessage(err)}` });
    }
  });

  fastify.get('/ride/getSimilarRides/route/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getSimilarRidesByRoute',
        summary: 'Get rides with similar routes',
        params: {
          type: 'object',
          required: ['rideid'],
          properties: { rideid: { type: 'string' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValue = parseInt(rideid, 10);

    if (!rideidValue) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRidesWithSimilarRoutes(fastify, id, rideidValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/getSimilarRides/effort/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getSimilarRidesByEffort',
        summary: 'Get rides with similar efforts',
        params: {
          type: 'object',
          required: ['rideid'],
          properties: { rideid: { type: 'string' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValue = parseInt(rideid, 10);

    if (!rideidValue) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRidesWithSimilarEfforts(fastify, id, rideidValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });
}

module.exports = ridesRoutes;
import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

