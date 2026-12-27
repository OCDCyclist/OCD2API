const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const fastifyFactory = require('fastify');

const dbQueriesPaths = [require.resolve('../db/repositories/clusters.ts')];
const clusteringPath = require.resolve('../utility/clustering');
const routePath = require.resolve('../routes/cluster.ts');
const queryNames = [
  'getRidesforCluster',
  'getRidesforCentroid',
  'setClusterCentroidName',
  'setClusterCentroidColor',
  'getClusterCentroidDefinitions',
  'getAllClusterDefinitions',
  'getClusterDefinition',
  'getDistinctClusterCentroids',
  'getActiveCentroid',
  'setClusterActive',
  'deleteCluster',
  'upsertCluster',
];

function createHarness(overrides = {}) {
  const paths = [...dbQueriesPaths, clusteringPath, routePath];
  const previous = new Map(paths.map((path) => [path, require.cache[path]]));
  const mockedQueries = new Module(dbQueriesPaths[0], module);
  mockedQueries.filename = dbQueriesPaths[0];
  mockedQueries.loaded = true;
  mockedQueries.exports = Object.fromEntries(queryNames.map((name) => [
    name,
    async (...args) => {
      if (overrides[name]) return overrides[name](...args);
      return name === 'upsertCluster' || name === 'setClusterActive' ? true : [];
    },
  ]));
  const mockedClustering = new Module(clusteringPath, module);
  mockedClustering.filename = clusteringPath;
  mockedClustering.loaded = true;
  mockedClustering.exports = {
    clusterRides: async (...args) => overrides.clusterRides?.(...args) ?? true,
  };
  for (const path of dbQueriesPaths) require.cache[path] = mockedQueries;
  require.cache[clusteringPath] = mockedClustering;
  delete require.cache[routePath];
  const route = require(routePath);
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId: overrides.riderId ?? '7' };
  });
  fastify.decorate('pg', {
    query: async (...args) => {
      overrides.backgroundCalls?.push(args);
      return { rows: [], rowCount: 1 };
    },
  });

  return {
    fastify,
    route,
    restore() {
      for (const path of paths) {
        delete require.cache[path];
        const cachedModule = previous.get(path);
        if (cachedModule) require.cache[path] = cachedModule;
      }
    },
  };
}

test('serves cluster reads and validates route identifiers', async (t) => {
  let failQuery;
  const harness = createHarness({
    getRidesforCluster: async () => [{ rideid: 1 }],
    getRidesforCentroid: async () => [{ rideid: 2 }],
    getClusterDefinition: async () => [{ clusterid: 4, name: 'commute' }],
    getClusterCentroidDefinitions: async () => [{ centroid: 1 }],
    getDistinctClusterCentroids: async () => [{ centroid: 2 }],
    getAllClusterDefinitions: async () => [{ clusterid: 4 }],
    ...Object.fromEntries(queryNames.map((name) => [
      name,
      async (...args) => {
        if (failQuery === name) throw new Error('database unavailable');
        if (name === 'getRidesforCluster') return [{ rideid: 1 }];
        if (name === 'getRidesforCentroid') return [{ rideid: 2 }];
        if (name === 'getClusterDefinition') return [{ clusterid: 4, name: 'commute' }];
        if (name === 'getClusterCentroidDefinitions') return [{ centroid: 1 }];
        if (name === 'getDistinctClusterCentroids') return [{ centroid: 2 }];
        if (name === 'getAllClusterDefinitions') return [{ clusterid: 4 }];
        return [];
      },
    ])),
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.deepEqual(JSON.parse((await harness.fastify.inject(
    '/cluster/getRidesByCluster?clusterId=4&cluster=1',
  )).body), [{ rideid: 1 }]);
  assert.deepEqual(JSON.parse((await harness.fastify.inject(
    '/cluster/getRidesByCentroid?clusterId=4',
  )).body), [{ rideid: 2 }]);
  assert.deepEqual(JSON.parse((await harness.fastify.inject(
    '/cluster/getClusterDefinition?clusterId=4',
  )).body), { clusterid: 4, name: 'commute' });
  assert.deepEqual(JSON.parse((await harness.fastify.inject(
    '/cluster/allClusterCentroids',
  )).body), [{ centroid: 1 }]);
  assert.deepEqual(JSON.parse((await harness.fastify.inject(
    '/cluster/distinctClusterCentroids',
  )).body), [{ centroid: 2 }]);
  assert.deepEqual(JSON.parse((await harness.fastify.inject(
    '/cluster/getAllClusterDefinitions',
  )).body), [{ clusterid: 4 }]);

  assert.equal((await harness.fastify.inject('/cluster/getRidesByCluster?clusterId=x&cluster=1')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/cluster/getRidesByCentroid?clusterId=4')).statusCode, 200);

  failQuery = 'getClusterDefinition';
  const definitionFailure = await harness.fastify.inject('/cluster/getClusterDefinition?clusterId=4');
  assert.equal(definitionFailure.statusCode, 500);
  assert.deepEqual(JSON.parse(definitionFailure.body), { error: 'Database error: database unavailable' });

  failQuery = 'getAllClusterDefinitions';
  const definitionsFailure = await harness.fastify.inject('/cluster/getAllClusterDefinitions');
  assert.equal(definitionsFailure.statusCode, 500);
  assert.deepEqual(JSON.parse(definitionsFailure.body), { error: 'Database error: database unavailable' });
});

test('updates cluster and centroid state, including the default-centroid path', async (t) => {
  const backgroundCalls = [];
  let clusterResult = true;
  const harness = createHarness({
    backgroundCalls,
    clusterRides: async () => clusterResult,
    getActiveCentroid: async () => [{ clusterid: 5 }],
    getRidesforCentroid: async () => [{ rideid: 3 }],
    setClusterCentroidName: async () => true,
    setClusterCentroidColor: async () => true,
    setClusterActive: async () => true,
    deleteCluster: async () => true,
    upsertCluster: async () => true,
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const defaultCentroid = await harness.fastify.inject('/cluster/getRidesByCentroid?clusterId=0');
  assert.equal(defaultCentroid.statusCode, 200);
  assert.deepEqual(JSON.parse(defaultCentroid.body), [{ rideid: 3 }]);

  for (const [url, body] of [
    ['/cluster/centroid/name', { clusterId: 4, cluster: 1, name: 'Commute' }],
    ['/cluster/centroid/color', { clusterId: 4, cluster: 1, color: '#123456' }],
    ['/cluster/update', {
      clusterId: 4,
      startyear: 2020,
      endyear: 2025,
      clustercount: 4,
      fields: 'distance',
      active: true,
    }],
  ]) {
    assert.equal((await harness.fastify.inject({ method: 'POST', url, payload: body })).statusCode, 200);
  }
  assert.equal((await harness.fastify.inject('/cluster/cluster?clusterid=4')).statusCode, 200);
  assert.equal((await harness.fastify.inject('/cluster/setActive?clusterid=4')).statusCode, 200);
  assert.equal((await harness.fastify.inject('/cluster/delete?clusterid=4')).statusCode, 200);
  await new Promise(setImmediate);
  assert.equal(backgroundCalls.length, 4);

  clusterResult = false;
  assert.equal((await harness.fastify.inject('/cluster/cluster?clusterid=4')).statusCode, 500);
});

test('returns validation and operation errors for cluster mutations', async (t) => {
  const harness = createHarness({
    setClusterActive: async () => { throw new Error('database unavailable'); },
    deleteCluster: async () => { throw new Error('database unavailable'); },
    setClusterCentroidName: async () => false,
    setClusterCentroidColor: async () => false,
    upsertCluster: async () => false,
    clusterRides: async () => { throw new Error('clustering failed'); },
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const invalidRiderHarness = createHarness({ riderId: 'invalid' });
  await invalidRiderHarness.fastify.register(invalidRiderHarness.route);
  const invalid = await invalidRiderHarness.fastify.inject('/cluster/allClusterCentroids');
  assert.equal(invalid.statusCode, 400);
  invalidRiderHarness.restore();
  await invalidRiderHarness.fastify.close();

  assert.equal((await harness.fastify.inject('/cluster/cluster?clusterid=4')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/cluster/setActive?clusterid=4')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/cluster/delete?clusterid=4')).statusCode, 500);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/cluster/centroid/name',
    payload: { clusterId: 4, cluster: 1, name: 'name-that-is-too-long' },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/cluster/centroid/name',
    payload: { clusterId: 4, cluster: 1, name: 'Name' },
  })).statusCode, 500);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/cluster/centroid/color',
    payload: { clusterId: 4, cluster: 1, color: 'this-color-is-too-long' },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/cluster/centroid/color',
    payload: { clusterId: 4, cluster: 1, color: '#123456' },
  })).statusCode, 500);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/cluster/update',
    payload: { startyear: 2020, endyear: 2025, clustercount: 3, fields: 'distance', active: true },
  })).statusCode, 500);
});

test('covers malformed cluster read results and query validation branches', async (t) => {
  let failQuery;
  const harness = createHarness(Object.fromEntries(queryNames.map((name) => [
    name,
    async () => {
      if (failQuery === name) throw new Error('database unavailable');
      if (name === 'getClusterDefinition') return [];
      if (['getRidesforCluster', 'getRidesforCentroid', 'getClusterCentroidDefinitions',
        'getDistinctClusterCentroids', 'getAllClusterDefinitions'].includes(name)) {
        return null;
      }
      return [];
    },
  ])));
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  for (const url of [
    '/cluster/getRidesByCluster?clusterId=4&cluster=1',
    '/cluster/getRidesByCentroid?clusterId=4',
    '/cluster/allClusterCentroids',
    '/cluster/distinctClusterCentroids',
    '/cluster/getClusterDefinition?clusterId=4',
    '/cluster/getAllClusterDefinitions',
  ]) {
    const response = await harness.fastify.inject(url);
    assert.equal(response.statusCode, 200, url);
    assert.deepEqual(JSON.parse(response.body), [], url);
  }

  const invalidRequests = [
    { url: '/cluster/getRidesByCluster?clusterId=x&cluster=1' },
    { url: '/cluster/getRidesByCluster?clusterId=4&cluster=x' },
    { url: '/cluster/getClusterDefinition?clusterId=x' },
    { url: '/cluster/cluster?clusterid=x' },
    { url: '/cluster/setActive?clusterid=x' },
    { url: '/cluster/delete?clusterid=x' },
    { method: 'POST', url: '/cluster/centroid/name', payload: { clusterId: 'x', cluster: 1, name: 'x' } },
    { method: 'POST', url: '/cluster/centroid/name', payload: { clusterId: 4, cluster: 'x', name: 'x' } },
    { method: 'POST', url: '/cluster/centroid/name', payload: { clusterId: 4, cluster: 1, name: 7 } },
    { method: 'POST', url: '/cluster/centroid/color', payload: { clusterId: 'x', cluster: 1, color: '#123456' } },
    { method: 'POST', url: '/cluster/centroid/color', payload: { clusterId: 4, cluster: 'x', color: '#123456' } },
    { method: 'POST', url: '/cluster/centroid/color', payload: { clusterId: 4, cluster: 1, color: 7 } },
    { method: 'POST', url: '/cluster/update', payload: { clusterId: 'x' } },
    { method: 'POST', url: '/cluster/update', payload: { startyear: 'x' } },
    { method: 'POST', url: '/cluster/update', payload: { startyear: 2020, endyear: 'x' } },
    { method: 'POST', url: '/cluster/update', payload: { startyear: 2020, endyear: 2025, clustercount: 'x' } },
    { method: 'POST', url: '/cluster/update', payload: { startyear: 2020, endyear: 2025, clustercount: 3, fields: 7 } },
    { method: 'POST', url: '/cluster/update', payload: { startyear: 2020, endyear: 2025, clustercount: 3, fields: 'distance', active: 'true' } },
  ];
  for (const request of invalidRequests) {
    assert.equal((await harness.fastify.inject(request)).statusCode, 400, request.url);
  }

  for (const [name, url] of [
    ['getRidesforCluster', '/cluster/getRidesByCluster?clusterId=4&cluster=1'],
    ['getRidesforCentroid', '/cluster/getRidesByCentroid?clusterId=4'],
    ['getClusterCentroidDefinitions', '/cluster/allClusterCentroids'],
    ['getDistinctClusterCentroids', '/cluster/distinctClusterCentroids'],
  ]) {
    failQuery = name;
    assert.equal((await harness.fastify.inject(url)).statusCode, 500, url);
  }
});
