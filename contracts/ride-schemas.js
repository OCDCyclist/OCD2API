const nullable = (type) => ({ type, nullable: true });

const rideDetailSchema = {
  type: 'object',
  additionalProperties: true,
  required: [
    'rideid',
    'date',
    'distance',
    'speedavg',
    'speedmax',
    'cadence',
    'hravg',
    'hrmax',
    'title',
    'poweravg',
    'powermax',
    'bikeid',
    'bikename',
    'stravaname',
    'stravaid',
    'comment',
    'elevationgain',
    'elapsedtime',
    'powernormalized',
    'intensityfactor',
    'tss',
    'matches',
    'trainer',
    'elevationloss',
    'datenotime',
    'device_name',
    'fracdim',
    'tags',
    'calculated_weight_kg',
    'cluster',
    'hrzones',
    'powerzones',
    'cadencezones',
  ],
  properties: {
    rideid: { type: 'integer' },
    date: { type: 'string' },
    distance: { type: 'number' },
    speedavg: { type: 'number' },
    speedmax: { type: 'number' },
    cadence: { type: 'number' },
    hravg: { type: 'number' },
    hrmax: { type: 'number' },
    title: { type: 'string' },
    poweravg: { type: 'number' },
    powermax: { type: 'number' },
    bikeid: nullable('integer'),
    bikename: { type: 'string' },
    stravaname: { type: 'string' },
    stravaid: nullable('integer'),
    comment: nullable('string'),
    elevationgain: { type: 'number' },
    elapsedtime: { type: 'number' },
    powernormalized: { type: 'number' },
    intensityfactor: { type: 'number' },
    tss: { type: 'number' },
    matches: nullable('integer'),
    trainer: { type: 'integer' },
    elevationloss: { type: 'number' },
    datenotime: nullable('string'),
    device_name: nullable('string'),
    fracdim: { type: 'number' },
    tags: nullable('string'),
    calculated_weight_kg: nullable('number'),
    cluster: nullable('string'),
    hrzones: { type: 'array', items: { type: 'number' } },
    powerzones: { type: 'array', items: { type: 'number' } },
    cadencezones: { type: 'array', items: { type: 'number' } },
  },
};

const errorSchema = {
  type: 'object',
  additionalProperties: true,
  required: ['error'],
  properties: {
    error: { type: 'string' },
  },
};

const rideIdParamsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['rideid'],
  properties: {
    rideid: { type: 'string' },
  },
};

const rideDetailContract = {
  params: rideIdParamsSchema,
  response: {
    200: {
      description: 'Ride detail, or an empty object when no ride is found.',
      oneOf: [
        rideDetailSchema,
        { type: 'object', maxProperties: 0 },
      ],
    },
    400: errorSchema,
    500: errorSchema,
  },
};

const rideMetricsContract = {
  params: rideIdParamsSchema,
  response: {
    200: {
      description: 'Metric rows for the ride.',
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
        required: ['metric', 'period', 'metric_value', 'starttime'],
        properties: {
          metric: {
            type: 'string',
            enum: [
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
          },
          period: { type: 'number' },
          metric_value: { type: 'number' },
          starttime: { type: 'string' },
        },
      },
    },
    400: errorSchema,
    500: errorSchema,
  },
};

module.exports = { rideDetailContract, rideMetricsContract };
