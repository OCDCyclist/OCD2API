const assert = require('node:assert/strict');
const test = require('node:test');

const { calculateMatches } = require('../processing/calculateMatches');
const { calculateRideBoundingBox } = require('../processing/calculateRideBoundingBox');
const { calculateRideFractalDimension } = require('../processing/calculateRideFractalDimension');
const {
  calculateAltitudeMetrics,
  calculateCadenceMetrics,
  calculateHeartRateMetrics,
  calculateHeartRateRecoveryMetrics,
  calculatePowerMetrics,
  calculateSpeedMetrics,
  calculateTemperatureMetrics,
  nSecondAverageMax,
  RollingAverageType,
} = require('../processing/calculatePowerData');
const { calculateZones } = require('../processing/calculateZones');

test('calculates a bounding box and handles missing locations', () => {
  assert.deepEqual(calculateRideBoundingBox(null), {
    minlatitude: 0,
    minlongitude: 0,
    maxlatitude: 0,
    maxlongitude: 0,
    centerlatitude: 0,
    centerlongitude: 0,
  });
  assert.deepEqual(calculateRideBoundingBox([[34, -118], [36, -117]]), {
    minlatitude: 34,
    minlongitude: -118,
    maxlatitude: 36,
    maxlongitude: -117,
    centerlatitude: 35,
    centerlongitude: -117.5,
  });
});

test('calculates power matches, rejects invalid definitions, and tolerates missing heart-rate samples', () => {
  assert.deepEqual(calculateMatches([], [], { period: 2, targetftp: 100 }, 200), []);
  assert.deepEqual(calculateMatches([200], [], { period: 0, targetftp: 100 }, 200), []);
  assert.deepEqual(calculateMatches([200], [], { period: 1, targetftp: 0 }, 200), []);

  const matches = calculateMatches(
    [50, 50, 110, 110, 100, 50],
    [90, 95, 150, 160, 140, 130],
    { type: 'effort', period: 2, targetftp: 100 },
    100
  );
  assert.deepEqual(matches, [{
    type: 'effort',
    period: 2,
    targetFTP: 100,
    startIndex: 2,
    actualperiod: 3,
    maxaveragepower: 110,
    averagepower: 107,
    peakpower: 110,
    averageheartrate: 150,
  }]);

  const withoutHeartRate = calculateMatches(
    [110, 110],
    [],
    { type: 'effort', period: 2, targetftp: 100 },
    100
  );
  assert.equal(withoutHeartRate[0].averageheartrate, 0);
});

test('calculates zones and rejects empty or invalid inputs', () => {
  assert.deepEqual(calculateZones([], [10, 20]), []);
  assert.deepEqual(calculateZones([10, 20], ['low', 'high']), []);
  assert.deepEqual(calculateZones([10, 20], [10]), []);
  assert.deepEqual(calculateZones([5, 10, 15, 20, 25], [10, 20]), [2, 3]);
});

test('returns a default fractal dimension for an empty route and computes a finite value for a route', () => {
  assert.equal(calculateRideFractalDimension([]), 1);
  const dimension = calculateRideFractalDimension(
    [[34.05, -118.25], [34.06, -118.24], [34.07, -118.26]],
    [5, 10, 20, 50]
  );
  assert.ok(Number.isFinite(dimension));
  assert.ok(dimension > 0);
});

test('finds rolling maximum and minimum averages and handles unsupported windows', () => {
  assert.deepEqual(nSecondAverageMax([1, 4, 2], 2, 1, RollingAverageType.MAX), {
    metric_value: 3,
    startIndex: 1,
    period: 2,
  });
  assert.deepEqual(nSecondAverageMax([1, 4, 2], 2, 1, RollingAverageType.MIN), {
    metric_value: 2.5,
    startIndex: 0,
    period: 2,
  });
  assert.deepEqual(nSecondAverageMax([1, 4, 2], 0, 1, RollingAverageType.MAX), {
    metric_value: 2.3,
    startIndex: 0,
    period: 0,
  });
  assert.deepEqual(nSecondAverageMax([], 0, 1, RollingAverageType.MAX), {
    metric_value: 0,
    startIndex: -1,
    period: 0,
  });
  assert.deepEqual(nSecondAverageMax([1, 2], 3, 0, RollingAverageType.MAX), {
    metric_value: 0,
    startIndex: -1,
    period: 3,
  });
  assert.equal(nSecondAverageMax([1, 4, 2], 1, 0, 'unsupported').metric_value, 4);
});

test('builds stream metrics and handles empty, short, and populated streams', () => {
  assert.deepEqual(calculatePowerMetrics([]), []);
  assert.deepEqual(calculateCadenceMetrics(null), []);
  assert.deepEqual(calculateHeartRateMetrics([]), []);
  assert.deepEqual(calculateTemperatureMetrics([]), []);
  assert.deepEqual(calculateSpeedMetrics([]), []);
  assert.deepEqual(calculateAltitudeMetrics([]), []);

  const shortPower = calculatePowerMetrics([100, 200]);
  assert.equal(shortPower.length, 9);
  assert.deepEqual(shortPower.at(-1), {
    metric: 'normalized',
    metric_value: 0,
    startIndex: 0,
    period: 0,
  });
  assert.equal(calculatePowerMetrics(Array(30).fill(200)).at(-1).metric_value, 200);
  assert.equal(calculateCadenceMetrics([30, 50])[0].metric_value, 50);
  assert.equal(calculateHeartRateMetrics([100, 120])[0].metric_value, 110);
  assert.equal(calculateTemperatureMetrics([0])[0].metric_value, 32);
  assert.equal(calculateSpeedMetrics([1])[0].metric_value, 2.24);
  assert.equal(calculateAltitudeMetrics([1])[0].metric_value, 3.3);
});

test('calculates heart-rate recovery for a sustained effort and skips weak efforts', () => {
  const power = Array(130).fill(0);
  power.splice(1, 3, 200, 210, 200);
  const heartRate = Array(130).fill(80);
  heartRate.splice(2, 8, 150, 145, 140, 135, 130, 125, 120, 115);

  const config = {
    minpeakpower: 150,
    mineffortdurationsec: 2,
    minpeakhr: 140,
    stoppedalingthreshold: 30,
    maxhrrwindowsec: 8,
    samplingratehz: 1,
  };
  const result = calculateHeartRateRecoveryMetrics(heartRate, power, config);
  assert.equal(result.length, 1);
  assert.equal(result[0].start, 1);
  assert.equal(result[0].idxStopPedaling, 4);
  assert.equal(result[0].hrPeak, 150);
  assert.equal(result[0].HRR60, 70);
  assert.equal(result[0].HRR120, 70);
  assert.ok(Number.isFinite(result[0].tau));

  assert.deepEqual(
    calculateHeartRateRecoveryMetrics(heartRate, power, { ...config, minpeakhr: 200 }),
    []
  );
});
