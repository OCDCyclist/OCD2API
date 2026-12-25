const assert = require('node:assert/strict');
const test = require('node:test');
const fastifyFactory = require('fastify');
const swagger = require('@fastify/swagger');
const registerOpenApiRoute = require('../contracts/openapi-route');
const swaggerOptions = require('../contracts/swagger-options');
const registerRoutes = require('../routes');

test('serves the OpenAPI contract without changing the access-check response', async (t) => {
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async () => {});
  fastify.register(swagger, swaggerOptions);
  registerRoutes(fastify);
  registerOpenApiRoute(fastify);

  t.after(async () => fastify.close());
  await fastify.ready();

  const contractResponse = await fastify.inject('/openapi.json');
  assert.equal(contractResponse.statusCode, 200);

  const contract = JSON.parse(contractResponse.body);
  assert.deepEqual(Object.keys(contract.paths).sort(), [
    '/checkAccess',
    '/cluster/getRidesByCluster',
    '/ride/getRidesByDOMMonth',
    '/ride/getRidesByDateRange',
    '/ride/getSimilarRides/effort/{rideid}',
    '/ride/getSimilarRides/route/{rideid}',
    '/ride/metrics/{rideid}',
    '/ride/rides/lastmonth',
    '/ride/rides/years',
    '/ride/ridesByDate',
    '/ride/ridesByYearDOW',
    '/ride/ridesByYearMonth',
    '/ride/ridesByYearMonthDOM',
    '/ride/ridesByYearTrainer',
    '/ride/{rideid}',
  ]);
  assert.equal(
    contract.paths['/checkAccess'].get.responses['200'].content['application/json'].schema.type,
    'string',
  );

  const rideDetail = contract.paths['/ride/{rideid}'].get;
  assert.equal(rideDetail.operationId, 'getRideById');
  assert.deepEqual(rideDetail.parameters[0], {
    schema: { type: 'string' },
    in: 'path',
    name: 'rideid',
    required: true,
  });
  assert.equal(
    rideDetail.responses['200'].content['application/json'].schema.oneOf[0].properties.tags.type,
    'string',
  );
  assert.equal(
    rideDetail.responses['200'].content['application/json'].schema.oneOf[1].maxProperties,
    0,
  );

  const rideMetrics = contract.paths['/ride/metrics/{rideid}'].get;
  assert.equal(rideMetrics.operationId, 'getRideMetricsById');
  assert.deepEqual(
    rideMetrics.responses['200'].content['application/json'].schema.items.properties.metric.enum,
    [
      'altitude',
      'altitudeHigh',
      'altitudeLow',
      'cadence',
      'heartrate',
      'normalized',
      'tempAvg',
      'tempMax',
      'tempMin',
      'velocity_smooth',
      'watts',
    ],
  );
  assert.equal(
    rideMetrics.responses['200'].content['application/json'].schema.items.properties.metric_value.type,
    'number',
  );

  const rideLists = [
    ['getRidesLastMonth', '/ride/rides/lastmonth'],
    ['getRidesHistory', '/ride/rides/years'],
    ['getRidesByDate', '/ride/ridesByDate'],
    ['getRidesByYearMonth', '/ride/ridesByYearMonth'],
    ['getRidesByYearMonthDayOfMonth', '/ride/ridesByYearMonthDOM'],
    ['getRidesByYearDOW', '/ride/ridesByYearDOW'],
    ['getRidesByDOMMonth', '/ride/getRidesByDOMMonth'],
    ['getRidesByDateRange', '/ride/getRidesByDateRange'],
    ['getRidesByYearTrainer', '/ride/ridesByYearTrainer'],
    ['getSimilarRidesByRoute', '/ride/getSimilarRides/route/{rideid}'],
    ['getSimilarRidesByEffort', '/ride/getSimilarRides/effort/{rideid}'],
    ['getRidesByCluster', '/cluster/getRidesByCluster'],
  ];
  for (const [operationId, path] of rideLists) {
    const operation = contract.paths[path].get;
    assert.equal(operation.operationId, operationId);
    assert.equal(operation.responses['200'].content['application/json'].schema.type, 'array');
    assert.equal(
      operation.responses['200'].content['application/json'].schema.items.properties.rideid.type,
      'integer',
    );
    assert.equal(
      operation.responses['200'].content['application/json'].schema.items.properties.bikeid.nullable,
      true,
    );
  }

  const similarRidesSchema = contract.paths['/ride/getSimilarRides/route/{rideid}']
    .get.responses['200'].content['application/json'].schema.items;
  assert.equal(similarRidesSchema.properties.hrzones.type, 'array');
  assert.equal(similarRidesSchema.required.includes('hrzones'), false);

  const accessResponse = await fastify.inject('/checkAccess');
  assert.equal(accessResponse.statusCode, 200);
  assert.equal(accessResponse.body, 'Access is verified');
});
