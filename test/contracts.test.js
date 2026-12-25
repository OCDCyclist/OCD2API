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
    '/ride/metrics/{rideid}',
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

  const accessResponse = await fastify.inject('/checkAccess');
  assert.equal(accessResponse.statusCode, 200);
  assert.equal(accessResponse.body, 'Access is verified');
});
