const assert = require('node:assert/strict');
const test = require('node:test');
const queries = {
  ...require('../db/repository')('weights'),
  ...require('../db/repositories/trends.ts'),
  ...require('../db/repository')('dashboard'),
  ...require('../db/repository')('reference'),
  ...require('../db/repositories/clusters.ts'),
  ...require('../db/repositories/segments.ts'),
  ...require('../db/repositories/rides.ts'),
  ...require('../db/repositories/calculations.ts'),
};
const { compress } = require('../utility/compression');

const fastify = (() => {
  const watts = compress([100, 120, 110], Uint16Array);
  const calls = [];
  const client = {
    query: async (...args) => query(...args),
    release() {},
  };
  async function query(sql, params) {
    calls.push([sql, params]);
    if (sql.includes('summarize_rides_and_goals')) return { rows: [{ ridecount: 1 }], rowCount: 1 };
    if (sql.includes('stravaid') && sql.includes('FROM') && sql.includes('rides')) {
      return { rows: [{ stravaid: 123 }], rowCount: 1 };
    }
    if (sql.includes('b.watts') && sql.includes('ride_metrics_binary')) {
      return { rows: [{ watts }], rowCount: 1 };
    }
    if (sql.includes('EXTRACT(YEAR FROM date)')) return { rows: [{ rideid: 1 }], rowCount: 1 };
    return { rows: [{ rideid: 1, stravaid: 123 }], rowCount: 0 };
  }
  return {
    pg: { query, connect: async () => client },
    calls,
  };
})();

const commonArguments = (fn) => [fastify, 7, 2024, 1, 1, 1, 1, 1].slice(0, fn.length);
const argsByName = {
  getFirstSegmentEffortDate: [fastify, 7, 1],
  upsertRides: [fastify, 7, [], 2581],
  upsertStarredSegment: [fastify, 7, {
    id: 1,
    name: 'Segment',
    distance: 1000,
    average_grade: 2,
    maximum_grade: 5,
    elevation_high: 100,
    elevation_low: 80,
    start_latlng: [1, 2],
    end_latlng: [3, 4],
    climb_category: 0,
  }],
  upsertStarredSegmentEffort: [fastify, 7, {
    id: 1,
    segment: { id: 1 },
    activity: { id: 123 },
    elapsed_time: 60,
    moving_time: 60,
    start_date_local: '2024-01-01T00:00:00Z',
    distance: 1000,
    start_index: 0,
    end_index: 10,
  }],
  updateSegmentStats: [fastify, 7, {
    id: 1,
    total_elevation_gain: 10,
    effort_count: 2,
    athlete_count: 1,
    athlete_segment_stats: { effort_count: 2 },
  }],
  processRideSegments: [fastify, 7, { segment_efforts: [] }, { accesstoken: 'token' }],
  processRideStreams: [fastify, 7, 1, 123, null],
  updateStarredSegments: [fastify, 7, [], { accesstoken: 'token' }],
  processSegmentEfforts: [fastify, 7, []],
  upsertWeight: [fastify, 7, '2024-01-01', 70, 0.2, 0.5],
  getCummulativesByYear: [fastify, 7, [2024]],
  getRidesHistory: [fastify, 7, [2024]],
  getRidesByDate: [fastify, 7, '2024-01-01'],
  getRidesByYearMonth: [fastify, 7, 2024, 1],
  getRidesByYearMonthDayOfMonth: [fastify, 7, 2024, 1, 2],
  getRidesByYearDOW: [fastify, 7, 2024, 1],
  getRidesByDOMMonth: [fastify, 7, 2, 1],
  getRidesByDateRange: [fastify, 7, '2024-01-01', '2024-02-01'],
  getRidesforCluster: [fastify, 7, 1, 1],
  getRidesByYearTrainer: [fastify, 7, 2024, true],
  getRidesSearch: [fastify, 7, Array(17).fill(null)],
  getStravaIdForRideId: [fastify, 7, 1],
  updateRide: [fastify, 7, 1, { title: 'Ride' }],
  updateRidesForClustering: [fastify, 7, [{ rideid: 1, cluster: 0 }]],
  updateClusterCentroids: [fastify, 7, 1, [Array(10).fill(1)]],
  setClusterCentroidName: [fastify, 7, 1, 1, 'Name'],
  setClusterCentroidColor: [fastify, 7, 1, 1, '#123456'],
  upsertCluster: [fastify, 7, 1, 2020, 2024, 3, 'distance', true],
  calculatePowerCurveMultiple: [fastify, 7, [1], 'overall'],
};

test('executes every exported database query helper against a fake PostgreSQL pool', async (t) => {
  const originalError = console.error;
  const originalLog = console.log;
  console.error = () => {};
  console.log = () => {};
  t.after(() => {
    console.error = originalError;
    console.log = originalLog;
  });

  const expectedNoQuery = new Set([
    'getRideByIdQuery',
    'processRideSegments',
    'updateStarredSegments',
    'processSegmentEfforts',
    'upsertRides',
  ]);
  for (const [name, query] of Object.entries(queries)) {
    const callsBefore = fastify.calls.length;
    const result = await query(...(argsByName[name] ?? commonArguments(query)));
    if (name === 'getRideByIdQuery') {
      assert.match(result, /SELECT/i);
    }
    if (!expectedNoQuery.has(name)) {
      assert.ok(fastify.calls.length > callsBefore, `${name} should query the fake database`);
    }
  }
});

test('rejects invalid Fastify dependencies across query helpers', async () => {
  for (const [name, query] of Object.entries(queries)) {
    if (name === 'getRideByIdQuery' || name === 'processRideSegments') continue;
    const args = [...(argsByName[name] ?? commonArguments(query))];
    args[0] = {};
    await assert.rejects(query(...args), /fastify/i, name);
  }
});
