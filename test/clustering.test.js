const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

const queriesPath = require.resolve('../db/repositories/clusters.ts');
const clusteringPath = require.resolve('../utility/clustering');

function loadClustering(overrides = {}) {
  const previousQueries = require.cache[queriesPath];
  const previousClustering = require.cache[clusteringPath];
  const calls = [];
  const names = [
    'getRidesForClusteringByYear',
    'updateRidesForClustering',
    'updateClusterCentroids',
    'getClusterCentroids',
    'getClusterDefinition',
  ];
  const queries = Object.fromEntries(names.map((name) => [
    name,
    async (...args) => {
      calls.push([name, ...args]);
      return overrides[name] ? overrides[name](...args) : undefined;
    },
  ]));

  const mockedQueries = new Module(queriesPath, module);
  mockedQueries.filename = queriesPath;
  mockedQueries.loaded = true;
  mockedQueries.exports = queries;
  require.cache[queriesPath] = mockedQueries;
  delete require.cache[clusteringPath];

  return {
    calls,
    clusterRides: require(clusteringPath).clusterRides,
    restore() {
      delete require.cache[clusteringPath];
      if (previousClustering) require.cache[clusteringPath] = previousClustering;
      if (previousQueries) require.cache[queriesPath] = previousQueries;
      else delete require.cache[queriesPath];
    },
  };
}

const rows = [
  { rideid: 1, distance: 10, speedavg: 20, elevationgain: 100, hravg: 120, powernormalized: 150 },
  { rideid: 2, distance: 20, speedavg: 30, elevationgain: 200, hravg: 130, powernormalized: 160 },
  { rideid: 3, distance: 30, speedavg: 40, elevationgain: 300, hravg: 140, powernormalized: 170 },
  { rideid: 4, distance: 40, speedavg: 50, elevationgain: 400, hravg: 150, powernormalized: 180 },
];

const centroids = rows.map((row, index) => ({
  cluster: index,
  distance_n: index / 4,
  speedavg_n: index / 4,
  elevationgain_n: index / 4,
  hravg_n: index / 4,
  powernormalized_n: index / 4,
}));

test('validates Fastify, rider, and cluster IDs before database access', async () => {
  const harness = loadClustering();
  const fastify = { pg: { query() {} } };
  try {
    await assert.rejects(harness.clusterRides(null, 1, 1), /Invalid parameter: fastify must be provided/);
    await assert.rejects(harness.clusterRides(fastify, '1', 1), /riderId must be an integer/);
    await assert.rejects(harness.clusterRides(fastify, 1, 1.5), /clusterId must be an integer/);
    assert.equal(harness.calls.length, 0);
  } finally {
    harness.restore();
  }
});

test('clusters rides and stores both assignments and centroids', async () => {
  const harness = loadClustering({
    getClusterDefinition: async () => [{ clusterid: 5 }],
    getRidesForClusteringByYear: async () => rows,
    getClusterCentroids: async () => centroids,
    updateRidesForClustering: async () => true,
    updateClusterCentroids: async () => true,
  });
  try {
    assert.equal(await harness.clusterRides({ pg: { query() {} } }, 7, 5), true);
    const rideUpdate = harness.calls.find(([name]) => name === 'updateRidesForClustering');
    const centroidUpdate = harness.calls.find(([name]) => name === 'updateClusterCentroids');
    assert.equal(rideUpdate[3].length, rows.length);
    assert.equal(centroidUpdate[4].length, 4);
    assert.ok(centroidUpdate[4].every((centroid) => centroid.length === 10));
  } finally {
    harness.restore();
  }
});

test('rejects missing definitions and returns false when either write fails', async () => {
  const fastify = { pg: { query() {} } };
  const noDefinition = loadClustering({ getClusterDefinition: async () => [] });
  try {
    await assert.rejects(noDefinition.clusterRides(fastify, 1, 1), /unique cluster/);
  } finally {
    noDefinition.restore();
  }

  const failedRideWrite = loadClustering({
    getClusterDefinition: async () => [{ clusterid: 5 }],
    getRidesForClusteringByYear: async () => rows,
    getClusterCentroids: async () => centroids,
    updateRidesForClustering: async () => false,
  });
  try {
    assert.equal(await failedRideWrite.clusterRides(fastify, 1, 5), false);
    assert.ok(!failedRideWrite.calls.some(([name]) => name === 'updateClusterCentroids'));
  } finally {
    failedRideWrite.restore();
  }

  const failedCentroidWrite = loadClustering({
    getClusterDefinition: async () => [{ clusterid: 5 }],
    getRidesForClusteringByYear: async () => rows,
    getClusterCentroids: async () => centroids,
    updateRidesForClustering: async () => true,
    updateClusterCentroids: async () => false,
  });
  try {
    assert.equal(await failedCentroidWrite.clusterRides(fastify, 1, 5), false);
  } finally {
    failedCentroidWrite.restore();
  }
});
