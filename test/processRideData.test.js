const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

const helpersPath = require.resolve('../db/dbHelpers');
const processRideDataPath = require.resolve('../processing/processRideData');

function loadProcessRideData(overrides = {}) {
  const previousHelpers = require.cache[helpersPath];
  const previousProcessor = require.cache[processRideDataPath];
  const calls = [];
  const functions = [
    'insertMetrics',
    'storeRideMetrics',
    'updateNormalizedPowerMetric',
    'getRiderZones',
    'updateRideZones',
    'getRiderFTP',
    'getRiderMatchDefinitions',
    'getRiderHRRConfiguration',
    'upsertRideMatch',
    'calculatePowerCurve',
    'convertZonesToObject',
    'upsertRideRecovery',
  ];
  const helpers = Object.fromEntries(functions.map((name) => [
    name,
    (...args) => {
      calls.push([name, ...args]);
      return overrides[name] ? overrides[name](...args) : Promise.resolve(undefined);
    },
  ]));

  const mockedHelpers = new Module(helpersPath, module);
  mockedHelpers.filename = helpersPath;
  mockedHelpers.loaded = true;
  mockedHelpers.exports = helpers;
  require.cache[helpersPath] = mockedHelpers;
  delete require.cache[processRideDataPath];

  return {
    calls,
    processRideData: require(processRideDataPath).processRideData,
    restore() {
      delete require.cache[processRideDataPath];
      if (previousProcessor) require.cache[processRideDataPath] = previousProcessor;
      if (previousHelpers) require.cache[helpersPath] = previousHelpers;
      else delete require.cache[helpersPath];
    },
  };
}

test('processes available ride streams, persists metrics, zones, matches, and power curve', async () => {
  const definition = { type: 'effort', period: 1, targetftp: 50 };
  const harness = loadProcessRideData({
    getRiderZones: async () => ({ riderid: 7 }),
    getRiderFTP: async () => 200,
    getRiderMatchDefinitions: async () => [definition],
    getRiderHRRConfiguration: async () => null,
    convertZonesToObject: () => ({
      HR: [100, 150, 200],
      Power: [100, 150, 200],
      Cadence: [60, 90, 120],
    }),
  });

  try {
    const ride = {
      watts: { data: [100, 110] },
      cadence: { data: [80, 90] },
      heartrate: { data: [100, 110] },
      temp: { data: [20, 21] },
      velocity_smooth: { data: [1, 2] },
      altitude: { data: [10, 20] },
    };

    await harness.processRideData({}, 7, 42, ride);

    const metricsCall = harness.calls.find(([name]) => name === 'insertMetrics');
    assert.equal(metricsCall[2], 42);
    assert.ok(metricsCall[3].length > 0);
    assert.ok(harness.calls.some(([name]) => name === 'updateNormalizedPowerMetric'));
    assert.ok(harness.calls.some(([name]) => name === 'updateRideZones'));
    assert.ok(harness.calls.some(([name]) => name === 'storeRideMetrics'));
    assert.ok(harness.calls.some(([name]) => name === 'calculatePowerCurve'));

    const matchCall = harness.calls.find(([name]) => name === 'upsertRideMatch');
    assert.ok(matchCall, 'a qualifying match should be persisted');
    assert.equal(matchCall[2], 42);
    assert.equal(matchCall[3], 'effort');
  } finally {
    harness.restore();
  }
});

test('handles absent streams and does not persist recovery without a rider config', async () => {
  const harness = loadProcessRideData({
    getRiderZones: async () => ({}),
    getRiderFTP: async () => 0,
    getRiderMatchDefinitions: async () => [],
    getRiderHRRConfiguration: async () => null,
    convertZonesToObject: () => ({ HR: [1, 2], Power: [1, 2], Cadence: [1, 2] }),
  });

  try {
    await harness.processRideData({}, 9, 99, {});

    const metricsCall = harness.calls.find(([name]) => name === 'insertMetrics');
    assert.deepEqual(metricsCall[3], []);
    const zonesCall = harness.calls.find(([name]) => name === 'updateRideZones');
    assert.deepEqual(zonesCall[3], [[], [], []]);
    assert.ok(!harness.calls.some(([name]) => name === 'upsertRideRecovery'));
    assert.ok(!harness.calls.some(([name]) => name === 'upsertRideMatch'));
  } finally {
    harness.restore();
  }
});
