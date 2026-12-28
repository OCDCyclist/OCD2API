import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const { DateTime } = require('luxon');
const tagRepositoryPath = require('node:fs').existsSync(require('node:path').join(__dirname, '..', 'db', 'dbTagQueries.ts'))
  ? '../db/dbTagQueries.ts'
  : '../db/dbTagQueries';
const { getTags, addTag, removeTag, assignTags} = require(tagRepositoryPath);
const { upsertWeight, getWeightTrackerData, getWeightPeriodData } = require('../db/repository')('weights');
const { getRiderPowerCurve } = require('../db/repository')('rides');
const { calculatePowerCurveMultiple } = require('../db/repository')('calculations');
const {isRiderId, isLocationId, isAssignmentId, isValidTagArray} = require('../utility/general')
const {
  arrayContract,
  bikeProperties,
  goalProperties,
  idParams,
  objectContract,
  powerCurveProperties,
  settingProperties,
} = require('../contracts/api-schemas');

type ErrorResponse = { error: string };
type OperationBody<Name extends keyof operations> =
  operations[Name] extends { requestBody: { content: { 'application/json': infer Body } } }
    ? Body
    : never;
type OperationReply<Name extends keyof operations, Status extends keyof operations[Name]['responses']> =
  operations[Name]['responses'][Status] extends { content: { 'application/json': infer Reply } }
    ? Reply
    : never;

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type WeightTracker = OperationReply<'getWeightTracker', 200>;
type NonEmptyWeightTracker = Exclude<WeightTracker, Record<string, never>>;
type AvailableBike = OperationReply<'getAvailableBikes', 200>[number];
type UserZone = OperationReply<'getUserZones', 200>[number];
type UserSetting = OperationReply<'getUserSettings', 200>[number];
type UserGoal = OperationReply<'getUserGoals', 200>[number];
type SavedGoal = OperationReply<'addUpdateGoal', 200>;
type RideIdRow = { rideid: number };

async function userRoutes(fastify: FastifyInstance) {

  fastify.post<{
    Body: OperationBody<'addWeight'>;
    Reply: OperationReply<'addWeight', 200> | ErrorResponse;
  }>('/addWeight', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addWeight',
        summary: 'Add or update a rider weight measurement',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['date', 'weight', 'bodyfatfraction', 'bodyh2ofraction'],
          properties: {
            date: { type: 'string', format: 'date' },
            weight: { type: 'number', minimum: 0 },
            bodyfatfraction: { type: 'number', minimum: 0 },
            bodyh2ofraction: { type: 'number', minimum: 0 },
          },
        },
        properties: {
          date: { type: 'string' },
          weight: { type: ['number', 'string'] },
          bodyfatfraction: { type: ['number', 'string'] },
          bodyh2ofraction: { type: ['number', 'string'] },
        },
        allowNull: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const {
      date,
      weight,
      bodyfatfraction,
      bodyh2ofraction,
    } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Input validation
    if (
      !date ||
      weight == null || bodyfatfraction == null || bodyh2ofraction == null
    ) {
      return reply.status(400).send({ error: 'Missing one or more required fields' });
    }

    // Validate the datetime string (YYYY-MM-DD HH:MM:SS)
    const parsedDate = DateTime.fromFormat(date, 'yyyy-MM-dd');
    if (!parsedDate.isValid) {
      return reply.status(400).send({ error: 'Invalid date format (expected YYYY-MM-DD)' });
    }

    // Convert to ISO format for PostgreSQL
    const isoDate = parsedDate.toISO();

    // Validate numerical fields
    const numericFields = { weight, bodyfatfraction, bodyh2ofraction};
    for (const [field, value] of Object.entries(numericFields)) {
      if (value < 0 || isNaN(value)) {
          return reply.status(400).send({ error: `Invalid value for numeric ${field}` });
      }
    }

    try {
      const weightUpdated = await upsertWeight(fastify, riderId, date, weight, bodyfatfraction, bodyh2ofraction);

      // Return the newly inserted weight data
      reply.status(200).send(weightUpdated.rows.length > 0 ? weightUpdated.rows[0] : null);

      // After successfully inserting or updating the weight, update cummulative weights.
      setImmediate(async () => {
        try {
          const updateCummulativesQuery = 'CALL public.update_riderweight_avg($1)';
          await fastify.pg.query(updateCummulativesQuery, [riderId]);
        } catch (updateError) {
          console.error('Error updating cummulatives:', updateError);
          // More error handling later.
        }
      });
    } catch (error) {
        console.error('Error inserting or updating new weight:', error);
        reply.status(500).send({ error: 'An error occurred while inserting or updating the weight measurement' });
    }
  });

  fastify.get<{
    Reply: WeightTracker | ErrorResponse;
  }>('/weighttracker', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'getWeightTracker',
        summary: 'Get weight tracker summary',
        tag: 'user',
        properties: {
          date: { type: 'string' },
          weight: { type: 'number' },
          bodyfatfraction: { type: 'number' },
          bodyh2ofraction: { type: 'number' },
        },
        allowEmptyObject: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result: { rows: NonEmptyWeightTracker[] } = await getWeightTrackerData(fastify, riderId);

      // If no rider weight tracking is found, return an empty object
      if (result.rows.length === 0) {
        return reply.code(200).send({} as NonEmptyWeightTracker);
      }

      // Send the rider weight tracker data
      return reply.code(200).send(result.rows[0]);

    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get<{
    Params: { period: string };
    Reply: OperationReply<'getWeightHistory', 200> | ErrorResponse;
  }>('/weight/:period', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getWeightHistory',
        summary: 'Get rider weight history',
        tag: 'user',
        params: idParams('period'),
        properties: {
          date: { type: 'string' },
          weight: { type: 'number' },
          weight7: { type: 'number' },
          weight30: { type: 'number' },
          weight365: { type: 'number' },
          bodyfatfraction: { type: 'number' },
          bodyfatfraction7: { type: 'number' },
          bodyfatfraction30: { type: 'number' },
          bodyfatfraction365: { type: 'number' },
          bodyh2ofraction: { type: 'number' },
          bodyh2ofraction7: { type: 'number' },
          bodyh2ofraction30: { type: 'number' },
          bodyh2ofraction365: { type: 'number' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { period } = request.params;

    const rideridtouse = riderIdNumber(riderId);
    if (rideridtouse === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const periodToUse =  (typeof(period) === 'string') ?  period.toLowerCase().trim() :'month';

    try {
      const rows = await getWeightPeriodData(fastify, rideridtouse, periodToUse);
      return reply.code(200).send(rows);

    } catch (err) {
      console.error('Database error getWeightPeriodData:', err);
      return reply.code(500).send({ error: 'Database error getWeightPeriodData' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getAvailableBikes', 200> | ErrorResponse;
  }>('/bikes', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getAvailableBikes',
        summary: 'Get non-retired bikes',
        tag: 'user',
        properties: {
          bikeid: bikeProperties.bikeid,
          bikename: bikeProperties.bikename,
          stravaname: bikeProperties.stravaname,
          isdefault: bikeProperties.isdefault,
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `Select bikeid, bikename, stravaname, isdefault from bikes where riderid = $1 and retired = 0;`;
    const params = [id]; // Array to store query parameters (starting with riderId)

    try {
      const { rows } = await fastify.pg.query<AvailableBike>(query, params);

      // If no bikes are found, return an empty array
      if (rows.length === 0) {
        return reply.code(200).send([]);
      }

      // Send the filtered rides
      return reply.code(200).send(rows);

    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getUserTags', 200> | ErrorResponse;
  }>('/user/tags', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserTags',
        summary: 'Get rider tags',
        tag: 'user',
        properties: {
          name: { type: 'string' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const tags = await getTags(fastify, riderId);
      return reply.code(200).send(tags);

    } catch (error) {
      console.error(`Error retrieving tags for riderid ${riderId}: `, error);
      return reply.code(500).send({ error: `Error retrieving tags for riderid ${riderId}: ${errorMessage(error)}}` });
    }
  });

  fastify.post<{
    Body: OperationBody<'addTag'>;
    Reply: OperationReply<'addTag', 200> | ErrorResponse;
  }>('/user/addTag', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addTag',
        summary: 'Add or update a rider tag',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'description'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 30 },
            description: { type: 'string', maxLength: 255 },
          },
        },
        properties: {
          tagid: { type: 'integer' },
          riderid: { type: 'integer' },
          name: { type: 'string' },
          description: { type: 'string' },
        },
        allowNull: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const {
      name,
      description
    } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Input validation
    if (
      name === null || description === null
    ) {
      return reply.status(400).send({ error: 'Missing one or more required fields' });
    }

    const invalidItems = [];
    // Validate the name is populated and description is at least a blank string
    if ( typeof(name) !== 'string' || name.trim().length === 0 || name.trim().length > 30) {
      invalidItems.push('Please provide a valid tag name')
    }
    if ( typeof(description) !== 'string' || description.trim().length > 255 ) {
      invalidItems.push('Please provide a description shorter than 255 characters or blank if not required')
    }

    if(invalidItems.length > 0){
      return reply.status(400).send({ error: invalidItems.join(', ') });
    }

    try {
      const tag = await addTag(fastify, riderId, name, description);
      return reply.code(200).send(tag.rows.length > 0 ? tag.rows[0] : null);

    } catch (error) {
      console.error(`Error adding tag for riderid ${riderId}: `, error);
      return reply.code(500).send({ error: `Error adding tag for riderid ${riderId}: ${errorMessage(error)}` });
    }

  });

  fastify.post<{
    Body: OperationBody<'saveTagAssignments'>;
    Reply: OperationReply<'saveTagAssignments', 200> | null | ErrorResponse;
  }>('/user/saveTagAssignments', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'saveTagAssignments',
        summary: 'Replace tags assigned to a location',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['locationId', 'assignmentId', 'tags'],
          properties: {
            locationId: { type: 'integer' },
            assignmentId: { type: 'integer' },
            tags: { type: 'array', items: { type: 'string', minLength: 1 } },
          },
        },
        properties: {
          success: { type: 'boolean' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const {
      locationId,
      assignmentId,
      tags
    } = request.body;

    if (!isRiderId(riderId)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    if (!isLocationId(locationId)) {
      return reply.code(400).send({ error: 'Invalid or missing locationId' });
    }

    if (!isAssignmentId(assignmentId)) {
      return reply.code(400).send({ error: 'Invalid or missing locationId' });
    }

    if (!isValidTagArray(tags)) {
      return reply.code(400).send({ error: 'Tags must be an array of strings' });
    }

    try {
      const tagsAdded = await assignTags(fastify, riderId, locationId, assignmentId, tags);
      return reply.code(200).send(tagsAdded.rows.length > 0 ? tagsAdded.rows : null);
    } catch (error) {
        console.error(`Error adding tag for riderid ${riderId}: `, error);
        return reply.code(500).send({ error: `Error adding tag for riderid ${riderId}: ${errorMessage(error)}` });
    }
  });

  fastify.delete<{
    Body: { name: unknown };
    Reply: { statusCode: number; message?: string; details?: unknown } | ErrorResponse;
  }>('/user/removeTag',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const {
      name
    } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const invalidItems = [];
    // Validate the name is populated.
    if ( typeof(name) !== 'string' || name.trim().length === 0 || name.trim().length > 30) {
      invalidItems.push('Please provide a valid tag name that you want to delete')
    }

    if(invalidItems.length > 0){
      return reply.status(400).send({ error: invalidItems.join(', ') });
    }

    try {
      const result = await removeTag(fastify, riderId, name);

      return reply.code(200).send(result);

    } catch (error) {
      console.error(`Error adding tag for riderid ${riderId}: `, error);
      return reply.code(500).send({ error: `Error adding tag for riderid ${riderId}: ${errorMessage(error)}` });
    }

  });

  fastify.get<{
    Reply: OperationReply<'getUserZones', 200> | ErrorResponse;
  }>('/user/zones', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserZones',
        summary: 'Get rider training zones',
        tag: 'user',
        properties: {
          zonetype: { type: 'string' },
          zonevalues: { type: 'string' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `Select zonetype, zonevalues from riderzones where riderid = $1;`
    const params = [id];

    try {
      const { rows } = await fastify.pg.query<UserZone>(query, params);

      // If no zones are found, return an empty array
      if (rows.length === 0) {
        return reply.code(200).send([]);
      }

      // Send the filtered rides
      return reply.code(200).send(rows);

    } catch (err) {
      console.error('Database error retrieving zones:', err);
      return reply.code(500).send({ error: 'Database error retrieving zones' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getUserPowerCurve', 200> | ErrorResponse;
  }>('/user/powercurve', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserPowerCurve',
        summary: 'Get rider power curve',
        tag: 'user',
        properties: powerCurveProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getRiderPowerCurve(fastify, id);
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error retrieving powercurve:', err);
      return reply.code(500).send({ error: 'Database error retrieving powercurve' });
    }
  });

  fastify.get<{
    Params: { year: string };
    Reply: { message: string } | ErrorResponse;
  }>('/user/powercurve/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    let query = `
        SELECT
            rideid
        FROM
            rides
        WHERE
            riderid = $1
            and EXTRACT(YEAR FROM date) = $2
        ORDER BY
            date;
        `;

    const params = [riderId, yearToRefresh];
    const { rows } = await fastify.pg.query<RideIdRow>(query, params);

    if(!Array.isArray(rows) || rows.length === 0){
      return reply.code(400).send({ error: `No rides exist for year: ${yearToRefresh}` });
    }

    try {
      const rideids = rows.map((ride) => ride.rideid);
      const update = await calculatePowerCurveMultiple(fastify, id, rideids, String(yearToRefresh));
      return reply.code(200).send({ message: `Powercurve for year: ${yearToRefresh} has been updated with ${update}` });
    } catch (err) {
      console.error(`Database error calculating powercurve for year: ${yearToRefresh}`, err);
      return reply.code(500).send({ error: `Database error calculating powercurve for year: ${yearToRefresh}` });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getUserSettings', 200> | ErrorResponse;
  }>('/user/settings', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserSettings',
        summary: 'Get rider settings history',
        tag: 'user',
        properties: settingProperties,
        allowNull: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `
        Select
          riderid,
          property,
          date,
          propertyvaluestring,
          propertyvalue
        from
          riderpropertyvalues
        where
          riderid = $1
        order by
          property,
          date;`;

    const params = [riderId];

    try {
      const { rows } = await fastify.pg.query<UserSetting>(query, params);
      return reply.code(200).send(rows);
    } catch (err) {
      console.error('Database error retrieving settings:', err);
      return reply.code(500).send({ error: 'Database error retrieving settings' });
    }
  });

  fastify.post<{
    Body: OperationBody<'addUserSettingValue'>;
    Reply: OperationReply<'addUserSettingValue', 200> | ErrorResponse | null;
  }>('/user/addUserSettingValue', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addUserSettingValue',
        summary: 'Add a rider setting value',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['property', 'value'],
          properties: {
            property: { type: 'string' },
            value: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }] },
          },
        },
        properties: settingProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { property, value } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const insertDate = new Date().toISOString().slice(0, 10);
    const query = `
      INSERT INTO riderpropertyvalues (riderid, property, propertyvalue, propertyvaluestring, date)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *`;

    let params;
    if (value === null || value === '' || isNaN(Number(value))) {
      params = [riderId, property, null, value, insertDate];
    } else {
      params = [riderId, property, Number(value), null, insertDate];
    }

    try {
      const { rows } = await fastify.pg.query<UserSetting>(query, params);
      return rows.length > 0 ? reply.code(200).send(rows[0]) :  null;
    } catch (err) {
      console.error('Database error addUserSettingValue:', err);
      return reply.code(500).send({ error: 'Database error addUserSettingValue' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getUserGoals', 200> | ErrorResponse;
  }>('/user/goals', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserGoals',
        summary: 'Get rider goals',
        tag: 'user',
        properties: goalProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `
      Select
        ridergoalid,
        goalid,
        case when goalid = 0 then 'distance'  when goalid = 1 then 'time' else 'unknown' end as type,
        week,
        month,
        year
      from
        ridergoals
      where
        riderid = $1
      order by
        goalid;
    `;

    const params = [riderId];

    try {
      const { rows } = await fastify.pg.query<UserGoal>(query, params);
      return reply.code(200).send(rows);
    } catch (err) {
      console.error('Database error retrieving goals:', err);
      return reply.code(500).send({ error: 'Database error retrieving goals' });
    }
  });

  fastify.post<{
    Body: OperationBody<'addUpdateGoal'>;
    Reply: OperationReply<'addUpdateGoal', 200> | ErrorResponse;
  }>('/user/addUpdateGoal', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addUpdateGoal',
        summary: 'Add or update a rider goal',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['ridergoalid', 'goalid', 'week', 'month', 'year'],
          properties: {
            ridergoalid: { type: 'integer' },
            goalid: { type: 'integer', minimum: 0 },
            week: { type: 'number', minimum: 0 },
            month: { type: 'number', minimum: 0 },
            year: { type: 'number', minimum: 0 },
          },
        },
        properties: {
          ridergoalid: { type: 'integer' },
          riderid: { type: 'integer' },
          goalid: { type: 'integer' },
          week: { type: 'number' },
          month: { type: 'number' },
          year: { type: 'number' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const {
      ridergoalid,
      goalid,
      week,
      month,
      year
    } = request.body;

    if( typeof goalid !== 'number' || goalid < 0) {
      return reply.code(400).send({ error: 'Invalid goalid' });
    }

    if( typeof week !== 'number' || week < 0) {
      return reply.code(400).send({ error: 'Invalid week value' });
    }

    if( typeof month !== 'number' || month < 0) {
      return reply.code(400).send({ error: 'Invalid month value' });
    }

    if( typeof year !== 'number' || year < 0) {
      return reply.code(400).send({ error: 'Invalid year value' });
    }

    const client = await fastify.pg.connect();
    try {
      await client.query('BEGIN');

      let result;
      if (ridergoalid > 0) {
        // Update existing
        result = await client.query<SavedGoal>(
          `UPDATE ridergoals
          SET goalid = $2, week = $3, month = $4, year = $5
          WHERE ridergoalid = $1 AND riderid = $6
          RETURNING *`,
          [ridergoalid, goalid, week, month, year, riderId]
        );
      } else {
        // Insert new
        result = await client.query<SavedGoal>(
          `INSERT INTO ridergoals ([goalid, week, month, year, riderId)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING *`,
          [goalid, week, month, year, riderId]
        );
      }

      await client.query('COMMIT');
      return reply.send(result.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err);
      return reply.code(500).send({ error: 'Failed to upsert ridergoals' });
    } finally {
      client.release();
    }
  });
}

module.exports = userRoutes;
