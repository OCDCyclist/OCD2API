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
    '/addWeight',
    '/bikes',
    '/checkAccess',
    '/cluster/allClusterCentroids',
    '/cluster/centroid/color',
    '/cluster/centroid/name',
    '/cluster/distinctClusterCentroids',
    '/cluster/getAllClusterDefinitions',
    '/cluster/getClusterDefinition',
    '/cluster/getRidesByCluster',
    '/cluster/update',
    '/dashboard/riderSummary',
    '/gear/addUpdateBike',
    '/gear/bikes',
    '/ocds/centuries',
    '/ocds/centuriesdetail',
    '/ocds/cummulatives',
    '/ocds/milestones/TenK',
    '/ocds/monthanddom',
    '/ocds/outdoorindoor',
    '/ocds/outdoorindooryearmonth',
    '/ocds/refresh/cummulatives',
    '/ocds/ridedayfractions',
    '/ocds/streaks/1',
    '/ocds/streaks/7days200',
    '/ocds/yearanddow',
    '/ocds/yearandmonth',
    '/reference/categoryLevels',
    '/ride/addRide',
    '/ride/getRidesByDOMMonth',
    '/ride/getRidesByDateRange',
    '/ride/getSimilarRides/effort/{rideid}',
    '/ride/getSimilarRides/route/{rideid}',
    '/ride/hrr/{rideid}',
    '/ride/matches/{rideid}',
    '/ride/metrics/{rideid}',
    '/ride/rides/lastmonth',
    '/ride/rides/years',
    '/ride/ridesByDate',
    '/ride/ridesByYearDOW',
    '/ride/ridesByYearMonth',
    '/ride/ridesByYearMonthDOM',
    '/ride/ridesByYearTrainer',
    '/ride/segments/{rideid}',
    '/ride/{rideid}',
    '/ride/{rideid}/update',
    '/rider/jobs/events',
    '/riders/login',
    '/riders/register',
    '/riders/{riderId}/password',
    '/segment/byDOW',
    '/segment/byMonth',
    '/segment/efforts/{segmentId}',
    '/segment/starred',
    '/user/addTag',
    '/user/addUpdateGoal',
    '/user/addUserSettingValue',
    '/user/goals',
    '/user/powercurve',
    '/user/saveTagAssignments',
    '/user/settings',
    '/user/tags',
    '/user/zones',
    '/weight/{period}',
    '/weighttracker',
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

  const areaOperations = [
    ['getRideSegmentEfforts', '/ride/segments/{rideid}', 'array'],
    ['getRideMatches', '/ride/matches/{rideid}', 'array'],
    ['getRideHrr', '/ride/hrr/{rideid}', 'array'],
    ['getReferencePowerLevels', '/reference/categoryLevels', 'array'],
    ['getStarredSegments', '/segment/starred', 'array'],
    ['getSegmentEfforts', '/segment/efforts/{segmentId}', 'array'],
    ['getUserZones', '/user/zones', 'array'],
    ['getUserPowerCurve', '/user/powercurve', 'array'],
    ['getUserSettings', '/user/settings', 'array'],
    ['getUserGoals', '/user/goals', 'array'],
    ['getBikes', '/gear/bikes', 'array'],
    ['getAllClusterCentroids', '/cluster/allClusterCentroids', 'array'],
    ['getAllClusterDefinitions', '/cluster/getAllClusterDefinitions', 'array'],
    ['getRiderSummary', '/dashboard/riderSummary', 'object'],
    ['getCumulativeMetrics', '/ocds/cummulatives', 'array'],
    ['getYearAndMonthMetrics', '/ocds/yearandmonth', 'array'],
    ['getRideDayFractions', '/ocds/ridedayfractions', 'array'],
  ];
  for (const [operationId, path, type] of areaOperations) {
    const operation = contract.paths[path].get;
    assert.equal(operation.operationId, operationId);
    assert.equal(operation.responses['200'].content['application/json'].schema.type, type);
  }

  assert.equal(
    contract.paths['/segment/starred'].get.responses['200']
      .content['application/json'].schema.items.properties.tags.nullable,
    true,
  );
  assert.equal(
    contract.paths['/gear/bikes'].get.responses['200']
      .content['application/json'].schema.items.additionalProperties,
    false,
  );

  const writeOperations = [
    ['addUpdateBike', '/gear/addUpdateBike', 'post', ['bikeid', 'bikename']],
    ['addWeight', '/addWeight', 'post', ['date', 'weight']],
    ['addTag', '/user/addTag', 'post', ['name', 'description']],
    ['saveTagAssignments', '/user/saveTagAssignments', 'post', ['locationId', 'assignmentId', 'tags']],
    ['addUserSettingValue', '/user/addUserSettingValue', 'post', ['property', 'value']],
    ['addUpdateGoal', '/user/addUpdateGoal', 'post', ['ridergoalid', 'goalid']],
    ['addRide', '/ride/addRide', 'post', ['date', 'distance']],
    ['updateRide', '/ride/{rideid}/update', 'post', []],
    ['updateClusterDefinition', '/cluster/update', 'post', ['clusterId', 'startyear']],
    ['setClusterCentroidName', '/cluster/centroid/name', 'post', ['clusterId', 'name']],
    ['setClusterCentroidColor', '/cluster/centroid/color', 'post', ['clusterId', 'color']],
    ['loginRider', '/riders/login', 'post', ['username', 'password']],
    ['registerRider', '/riders/register', 'post', ['username', 'email']],
    ['changeRiderPassword', '/riders/{riderId}/password', 'put', ['oldPassword', 'newPassword']],
    ['refreshCumulativeMetrics', '/ocds/refresh/cummulatives', 'post', ['date']],
  ];
  for (const [operationId, path, method, required] of writeOperations) {
    const operation = contract.paths[path][method];
    assert.equal(operation.operationId, operationId);
    const requiredFields =
      operation.requestBody.content['application/json'].schema.required ?? [];
    assert.deepEqual(requiredFields.filter((field) => required.includes(field)), required);
  }

  const accessResponse = await fastify.inject('/checkAccess');
  assert.equal(accessResponse.statusCode, 200);
  assert.equal(accessResponse.body, 'Access is verified');
});
