import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const fs = require('node:fs');
const path = require('node:path');
const { DateTime } = require('luxon');
const xss: (value: string | undefined) => string = require('xss');
const { Parser } = require('json2csv');
const { updateRide, getRidesSearch, rideDetailData } = require('../db/repository')('rides');
const backgroundJobsPath = fs.existsSync(path.join(__dirname, '..', 'processing', 'backgroundJobs.ts'))
  ? '../processing/backgroundJobs.ts'
  : '../processing/backgroundJobs';
const { enqueueBackgroundJob } = require(backgroundJobsPath);

type AddRideInput = operations['addRide']['requestBody']['content']['application/json'];
type AddRideResult = operations['addRide']['responses'][201]['content']['application/json'];
type UpdateRideInput = operations['updateRide']['requestBody']['content']['application/json'];

class RideValidationError extends Error {
  name = 'RideValidationError';
}

function convertElapsedTime(value: string): number {
  if (!/^\d{2}:\d{2}:\d{2}$/.test(value)) {
    throw new RideValidationError('Invalid elapsedTime format (expected hh:mm:ss)');
  }
  const [hours, minutes, seconds] = value.split(':').map(Number);
  if (minutes > 59 || seconds > 59) {
    throw new RideValidationError('Invalid elapsedTime format (expected hh:mm:ss)');
  }
  return hours * 3600 + minutes * 60 + seconds;
}

async function createRide(
  fastify: FastifyInstance,
  riderId: string | number,
  input: AddRideInput,
): Promise<AddRideResult> {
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
  } = input;

  if (
    !date ||
    distance == null || speedAvg == null || speedMax == null ||
    cadence == null || hrAvg == null || hrMax == null ||
    powerAvg == null || powerMax == null ||
    elevationGain == null || elapsedTime == null ||
    powerNormalized == null || trainer == null
  ) {
    throw new RideValidationError('Missing one or more required fields');
  }

  const parsedDate = DateTime.fromFormat(date, 'yyyy-MM-dd HH:mm:ss');
  if (!parsedDate.isValid) {
    throw new RideValidationError('Invalid date format (expected YYYY-MM-DD HH:MM:SS)');
  }

  for (const [field, value] of Object.entries({
    distance,
    speedAvg,
    speedMax,
    cadence,
    hrAvg,
    hrMax,
    powerAvg,
    powerMax,
    elevationGain,
    powerNormalized,
  })) {
    if (value < 0 || Number.isNaN(value)) {
      throw new RideValidationError(`Invalid value for numeric ${field}`);
    }
  }

  if (![0, 1].includes(trainer)) {
    throw new RideValidationError('Invalid value for trainer (should be 0 or 1)');
  }

  const elapsedTimeInSeconds = convertElapsedTime(elapsedTime);
  const result = await fastify.pg.query<AddRideResult>(`
    INSERT INTO rides (
      date, distance, speedavg, speedmax, cadence, hravg, hrmax, title,
      poweravg, powermax, bikeid, stravaid, comment, elevationgain, elapsedtime,
      powernormalized, trainer, riderid
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
      $16, $17, $18
    ) RETURNING rideid, riderid, date, distance, speedavg, speedmax, cadence, hravg,
      hrmax, title, poweravg, powermax, bikeid, stravaid, comment, elevationgain,
      elapsedtime, powernormalized, trainer;
  `, [
    parsedDate.toISO(),
    distance,
    speedAvg,
    speedMax,
    cadence,
    hrAvg,
    hrMax,
    xss(title),
    powerAvg,
    powerMax,
    bikeID,
    stravaID,
    xss(comment),
    elevationGain,
    elapsedTimeInSeconds,
    powerNormalized,
    trainer,
    riderId,
  ]);

  return result.rows[0];
}

async function queueRideMetricUpdate(
  fastify: FastifyInstance,
  riderId: string | number,
): Promise<string | number> {
  return enqueueBackgroundJob(
    fastify,
    'ride.metrics.refresh',
    `rider:${Number(riderId)}`,
    { riderId: Number(riderId) },
  );
}

async function queueRideMetricUpdateSafely(
  fastify: FastifyInstance,
  riderId: string | number,
): Promise<string | number | null> {
  try {
    return await queueRideMetricUpdate(fastify, riderId);
  } catch (error) {
    fastify.log.error({ err: error, riderId }, 'Unable to enqueue ride metric refresh');
    return null;
  }
}

async function updateRideAndQueue(
  fastify: FastifyInstance,
  riderId: string | number,
  rideId: string,
  updates: UpdateRideInput,
) {
  const result = await updateRide(fastify, riderId, rideId, updates);
  await queueRideMetricUpdateSafely(fastify, riderId);
  return result;
}

function buildRideSearchFilters(input: Record<string, string | number | undefined>) {
  return [
    input.startDate,
    input.endDate,
    input.minDistance,
    input.maxDistance,
    input.minSpeed,
    input.maxSpeed,
    input.minHrAvg,
    input.maxHrAvg,
    input.minElevation,
    input.maxElevation,
    input.minElapsedTime,
    input.maxElapsedTime,
    input.minPowerNormalized,
    input.maxPowerNormalized,
    input.minWeightKg,
    input.maxWeightKg,
    input.keyword,
  ].map((value) => value || null);
}

async function searchRides(
  fastify: FastifyInstance,
  riderId: string | number,
  input: Record<string, string | number | undefined>,
) {
  return getRidesSearch(fastify, riderId, buildRideSearchFilters(input));
}

async function exportRideCsv(
  fastify: FastifyInstance,
  riderId: string | number,
  rideId: number,
) {
  const csvData = await rideDetailData(fastify, riderId, rideId);
  return new Parser({ delimiter: ',', header: true }).parse(csvData);
}

module.exports = {
  RideValidationError,
  buildRideSearchFilters,
  createRide,
  exportRideCsv,
  queueRideMetricUpdate,
  queueRideMetricUpdateSafely,
  searchRides,
  updateRideAndQueue,
};
