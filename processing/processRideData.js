// processing/processRideData.js
const {
  calculatePowerMetrics,
  calculateCadenceMetrics,
  calculateHeartRateMetrics,
  calculateTemperatureMetrics,
  calculateSpeedMetrics,
  calculateAltitudeMetrics,
  calculateHeartRateRecoveryMetrics,
} = require("./calculatePowerData"); // <-- Adjust path as needed

const { calculateZones } = require("./calculateZones");
const { calculateMatches } = require("./calculateMatches");
const { getFastifyLogger } = require('../logging/logger');

const {
  insertMetrics,
  storeRideMetrics,
  updateNormalizedPowerMetric,
  getRiderZones,
  updateRideZones,
  getRiderFTP,
  getRiderMatchDefinitions,
  getRiderHRRConfiguration,
  upsertRideMatch,
  calculatePowerCurve,
  convertZonesToObject,
  upsertRideRecovery,
} = require("../db/dbHelpers");

async function processRideData(fastify, riderId, rideId, data) {
  const log = getFastifyLogger(fastify);
  // --- Fetch rider config ---
  const riderZones = await getRiderZones(fastify, riderId);
  const riderFTP = await getRiderFTP(fastify, riderId);
  const riderMatchDefinitions = await getRiderMatchDefinitions(fastify, riderId);
  const riderZoneObject = convertZonesToObject(fastify, riderZones);
  const riderHRRConfig = await getRiderHRRConfiguration(fastify, riderId);

  log.info({ riderId, rideId }, 'Rider data collected');

  // --- Compute metrics ---
  const combinedMetrics = [
    ...(data.watts ? calculatePowerMetrics(data.watts.data) : []),
    ...(data.cadence ? calculateCadenceMetrics(data.cadence.data) : []),
    ...(data.heartrate ? calculateHeartRateMetrics(data.heartrate.data) : []),
    ...(data.temp ? calculateTemperatureMetrics(data.temp.data) : []),
    ...(data.velocity_smooth ? calculateSpeedMetrics(data.velocity_smooth.data) : []),
    ...(data.altitude ? calculateAltitudeMetrics(data.altitude.data) : []),
  ];

  await insertMetrics(fastify, rideId, combinedMetrics);
  await updateNormalizedPowerMetric(fastify, riderId, rideId);

  // --- Heart Rate Recovery ---
  if (riderHRRConfig && data.heartrate && data.watts) {
    const recoveryMetrics = calculateHeartRateRecoveryMetrics(
      data.heartrate.data,
      data.watts.data,
      riderHRRConfig
    );
    await upsertRideRecovery(fastify, rideId, recoveryMetrics);
  }

  // --- Zone calculations ---
  const combinedZones = [
    data.heartrate ? calculateZones(data.heartrate.data, riderZoneObject.HR) : [],
    data.watts ? calculateZones(data.watts.data, riderZoneObject.Power) : [],
    data.cadence ? calculateZones(data.cadence.data, riderZoneObject.Cadence) : [],
  ];
  await updateRideZones(fastify, rideId, combinedZones);

  // --- Matches ---
  const allMatches = riderMatchDefinitions.reduce((acc, def) => {
    const matches = calculateMatches(
      data.watts?.data || [],
      data.heartrate?.data || [],
      def,
      riderFTP
    );
    return acc.concat(matches);
  }, []);

  for (const match of allMatches) {
    await upsertRideMatch(
      fastify,
      rideId,
      match.type,
      match.period,
      match.targetFTP,
      match.startIndex,
      match.actualperiod,
      match.maxaveragepower,
      match.averagepower,
      match.peakpower,
      match.averageheartrate
    );
  }

  // --- Store full ride and compute power curve ---
  await storeRideMetrics(fastify, rideId, data);
  await calculatePowerCurve(fastify, riderId, rideId);

  log.info({ riderId, rideId }, 'Finished processing ride data');
}

module.exports = { processRideData };
