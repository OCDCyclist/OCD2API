const nullable = (type) => ({ type, nullable: true });

const errorSchema = {
  type: 'object',
  additionalProperties: true,
  required: ['error'],
  properties: {
    error: { type: 'string' },
  },
};

const idParams = (name) => ({
  type: 'object',
  required: [name],
  properties: {
    [name]: { type: 'string' },
  },
});

const objectSchema = (properties) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});

const arraySchema = (properties) => ({
  type: 'array',
  items: objectSchema(properties),
});

const arrayContract = ({
  operationId,
  summary,
  tag,
  properties,
  params,
  querystring,
  body,
}) => ({
  tags: [tag],
  operationId,
  summary,
  security: [{ bearerAuth: [] }],
  ...(params ? { params } : {}),
  ...(querystring ? { querystring } : {}),
  ...(body ? { body } : {}),
  response: {
    200: arraySchema(properties),
    400: errorSchema,
    500: errorSchema,
  },
});

const objectContract = ({
  operationId,
  summary,
  tag,
  properties,
  params,
  body,
  responseCode = 200,
  allowEmptyArray = false,
  allowEmptyObject = false,
  allowNull = false,
}) => ({
  tags: [tag],
  operationId,
  summary,
  security: [{ bearerAuth: [] }],
  ...(params ? { params } : {}),
  ...(body ? { body } : {}),
  response: {
    [responseCode]: allowEmptyArray || allowEmptyObject || allowNull
      ? {
          oneOf: [
            objectSchema(properties),
            ...(allowEmptyArray ? [{ type: 'array', maxItems: 0 }] : []),
            ...(allowEmptyObject ? [{ type: 'object', maxProperties: 0 }] : []),
            ...(allowNull ? [{ type: 'null' }] : []),
          ],
        }
      : objectSchema(properties),
    400: errorSchema,
    500: errorSchema,
  },
});

const segmentProperties = {
  id: { type: 'integer' },
  name: { type: 'string' },
  distance: { type: 'number' },
  average_grade: { type: 'number' },
  maximum_grade: { type: 'number' },
  elevation_high: { type: 'number' },
  elevation_low: { type: 'number' },
  total_elevation_gain: { type: 'number' },
  total_elevation_loss: { type: 'number' },
  climb_category: { type: 'integer' },
  effort_count: { type: 'integer' },
  total_effort_count: { type: 'integer' },
  athlete_count: { type: 'integer' },
  starred_date: nullable('string'),
  pr_time: nullable('number'),
  pr_date: nullable('string'),
  tags: nullable('string'),
};

const segmentEffortProperties = {
  rank: { type: 'integer' },
  id: { type: 'integer' },
  strava_effortid: { type: 'integer' },
  strava_rideid: { type: 'integer' },
  segment_name: { type: 'string' },
  distance: { type: 'number' },
  total_elevation_gain: { type: 'number' },
  start_date: { type: 'string' },
  elapsed_time: { type: 'number' },
  moving_time: { type: 'number' },
  average_cadence: { type: 'number' },
  average_watts: { type: 'number' },
  average_heartrate: { type: 'number' },
  max_heartrate: { type: 'number' },
  start_index: { type: 'integer' },
  end_index: { type: 'integer' },
  tags: nullable('string'),
};

const rideSegmentEffortProperties = {
  rideid: { type: 'integer' },
  date: { type: 'string' },
  stravaid: { type: 'integer' },
  effortid: { type: 'integer' },
  elapsed_time: { type: 'number' },
  moving_time: { type: 'number' },
  distance: { type: 'number' },
  starttime: { type: 'string' },
  endtime: { type: 'string' },
  average_cadence: { type: 'number' },
  average_watts: { type: 'number' },
  average_heartrate: { type: 'number' },
  max_heartrate: { type: 'number' },
  name: { type: 'string' },
  climb_category: { type: 'integer' },
  effort_count: { type: 'integer' },
  rank: { type: 'integer' },
  id: { type: 'integer' },
};

const hrrProperties = {
  startindex: { type: 'integer' },
  endindex: { type: 'integer' },
  idxpeakpower: { type: 'integer' },
  idxhrpeak: { type: 'integer' },
  idxstoppedaling: { type: 'integer' },
  peakpower: { type: 'number' },
  hrpeak: { type: 'number' },
  hrr60: { type: 'number' },
  hrr120: { type: 'number' },
  tau: { type: 'number' },
};

const matchProperties = {
  type: { type: 'string' },
  period: { type: 'number' },
  targetpower: { type: 'number' },
  actualperiod: { type: 'number' },
  maxaveragepower: { type: 'number' },
  averagepower: { type: 'number' },
  peakpower: { type: 'number' },
  averageheartrate: { type: 'number' },
  starttime: { type: 'string' },
};

const bikeProperties = {
  bikeid: { type: 'integer' },
  bikename: { type: 'string' },
  brand: nullable('string'),
  make: nullable('string'),
  isdefault: { type: 'boolean' },
  retired: { type: 'boolean' },
  stravaname: nullable('string'),
  stravaid: nullable('string'),
  rides: { type: 'integer' },
  distance: { type: 'number' },
  hours: { type: 'number' },
  earliest: nullable('string'),
  latest: nullable('string'),
};

const bikeRecordProperties = {
  bikeid: { type: 'integer' },
  riderid: { type: 'integer' },
  bikename: { type: 'string' },
  brand: nullable('string'),
  make: nullable('string'),
  isdefault: { type: 'integer' },
  retired: { type: 'integer' },
  stravaname: nullable('string'),
  stravaid: nullable('string'),
};

const goalProperties = {
  ridergoalid: { type: 'integer' },
  goalid: { type: 'integer' },
  type: { type: 'string' },
  week: { type: 'number' },
  month: { type: 'number' },
  year: { type: 'number' },
};

const settingProperties = {
  riderid: { type: 'integer' },
  property: { type: 'string' },
  date: { type: 'string' },
  propertyvaluestring: nullable('string'),
  propertyvalue: nullable('number'),
};

const powerCurveProperties = {
  duration_seconds: { type: 'number' },
  max_power_watts: { type: 'number' },
  max_power_wkg: { type: 'number' },
  period: { type: 'string' },
  rideid: { type: 'integer' },
  date: { type: 'string' },
  stravaid: { type: 'integer' },
  title: { type: 'string' },
};

const referenceLevelProperties = {
  level: { type: 'string' },
  rank: { type: 'integer' },
  sec0005: { type: 'number' },
  sec0060: { type: 'number' },
  sec0300: { type: 'number' },
  sec1200: { type: 'number' },
};

const clusterDefinitionProperties = {
  clusterid: { type: 'integer' },
  startyear: { type: 'integer' },
  endyear: { type: 'integer' },
  clustercount: { type: 'integer' },
  fields: { type: 'string' },
  active: { type: 'boolean' },
};

const centroidDefinitionProperties = {
  clusterid: { type: 'integer' },
  startyear: { type: 'integer' },
  endyear: { type: 'integer' },
  cluster: { type: 'integer' },
  distance: { type: 'number' },
  speedavg: { type: 'number' },
  elevationgain: { type: 'number' },
  hravg: { type: 'number' },
  powernormalized: { type: 'number' },
  name: { type: 'string' },
  color: { type: 'string' },
  ride_count: { type: 'integer' },
};

const monthlyNames = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

const yearMonthProperties = {};
for (const key of [
  'rideyear',
  'total_distance_miles',
  ...monthlyNames.map((month) => `${month}_distance`),
  'total_elevationgain',
  ...monthlyNames.map((month) => `${month}_elevationgain`),
  'elapsedtime_hours',
  ...monthlyNames.map((month) => `${month}_elapsedtime_hours`),
  'avg_speed',
  ...monthlyNames.map((month) => `${month}_avg_speed`),
  'avg_cadence',
  ...monthlyNames.map((month) => `${month}_avg_cadence`),
  'avg_hr',
  ...monthlyNames.map((month) => `${month}_avg_hr`),
  'max_hr',
  ...monthlyNames.map((month) => `${month}_max_hr`),
  'avg_power',
  ...monthlyNames.map((month) => `${month}_avg_power`),
  'max_power',
  ...monthlyNames.map((month) => `${month}_max_power`),
]) {
  yearMonthProperties[key] = { type: key === 'rideyear' ? 'integer' : 'number' };
}

const cumulativeProperties = { ride_date: { type: 'string' } };
for (const period of ['1', '7', '30', '365', 'alltime']) {
  for (const metric of ['distance', 'elevationgain', 'elapsedtime']) {
    cumulativeProperties[`moving_total_${metric}${period}`] = { type: 'number' };
  }
  for (const metric of ['hr_average', 'power_average']) {
    cumulativeProperties[`moving_${metric}${period}`] = { type: 'number' };
  }
}
Object.assign(cumulativeProperties, {
  total_tss: { type: 'number' },
  fatigue: { type: 'number' },
  fitness: { type: 'number' },
  form: { type: 'number' },
  tss30: { type: 'number' },
  runconsecutivedays: { type: 'integer' },
  run7days200: { type: 'integer' },
});

const dashboardProperties = {};
for (const key of [
  'date',
  'miles_today_actual',
  'miles_week_actual',
  'miles_month_actual',
  'miles_year_actual',
  'miles_alltime_actual',
  'miles_week_target',
  'miles_month_target',
  'miles_year_target',
  'miles_week_delta',
  'miles_month_delta',
  'miles_year_delta',
  'miles_week_perday',
  'miles_month_perday',
  'miles_year_perday',
  'miles_alltime_perday',
  'elevation_today_actual',
  'elevation_week_actual',
  'elevation_month_actual',
  'elevation_year_actual',
  'elevation_alltime_actual',
  'elevation_alltime_perday',
  'time_today_actual',
  'time_week_actual',
  'time_month_actual',
  'time_year_actual',
  'time_alltime_actual',
  'time_week_target',
  'time_month_target',
  'time_year_target',
  'time_week_delta',
  'time_month_delta',
  'time_year_delta',
  'time_week_perday',
  'time_month_perday',
  'time_year_perday',
  'time_alltime_perday',
]) {
  dashboardProperties[key] = { type: 'string' };
}
dashboardProperties.total_days_alltime = { type: 'integer' };

module.exports = {
  arrayContract,
  bikeProperties,
  bikeRecordProperties,
  centroidDefinitionProperties,
  clusterDefinitionProperties,
  cumulativeProperties,
  dashboardProperties,
  goalProperties,
  hrrProperties,
  idParams,
  matchProperties,
  objectContract,
  powerCurveProperties,
  referenceLevelProperties,
  rideSegmentEffortProperties,
  segmentEffortProperties,
  segmentProperties,
  settingProperties,
  yearMonthProperties,
};
