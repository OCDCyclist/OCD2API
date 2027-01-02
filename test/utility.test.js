const assert = require('node:assert/strict');
const { deflateSync } = require('node:zlib');
const test = require('node:test');

const {
  isEmpty,
  isFastify,
  isIntegerValue,
  isRiderId,
  isSegmentId,
  isLocationId,
  isAssignmentId,
  isValidDate,
  isValidTagArray,
  isValidNumber,
  isValidRideArray,
  isValidYear,
  parseBoolean,
} = require('../utility/general');
const {
  convertCelsiusToFahrenheit,
  convertMetersPerSecondToMilesPerHour,
  convertMetersToFeet,
  convertMetersToMiles,
} = require('../utility/conversion');
const {
  formatDateTimeYYYYMMDDHHmmss,
  getFiveYearsEarlier,
  getRoundedCurrentDateISO,
  getSixMonthsEarlier,
  getTwelveMonthsEarlier,
} = require('../utility/dates');
const { nSecondAverageMax, RollingAverageType } = require('../utility/metrics');
const {
  compress,
  decompressFloatBuffer,
  decompressIntBuffer,
  inflateSync,
} = require('../utility/compression');
const {
  allValuesDefined,
  convertSegmentEffortToImperial,
  convertSegmentToImperial,
  convertSegmentToUpdateCount,
  convertToImperial,
  getLocalRideStartDate,
  removeTrailingZ,
} = require('../utility/strava');
const { roundValue } = require('../utility/numerical');

test('validates common values and identifiers', () => {
  assert.equal(isEmpty(null), true);
  assert.equal(isEmpty(undefined), true);
  assert.equal(isEmpty('value'), true);
  assert.equal(isEmpty({}), false);
  assert.equal(isEmpty([]), false);

  const fastify = { pg: { query() {} } };
  assert.equal(isFastify(fastify), true);
  assert.equal(isFastify({}), false);
  assert.equal(isFastify({ pg: { query: null } }), false);
  assert.equal(isFastify(null), false);
  assert.equal(isIntegerValue(3), true);
  assert.equal(isIntegerValue(3.1), false);
  assert.equal(isRiderId(3), true);
  assert.equal(isSegmentId(3), true);
  assert.equal(isLocationId(3), true);
  assert.equal(isAssignmentId(3), true);
  assert.equal(isValidNumber(3), true);
  assert.equal(isValidNumber(NaN), false);
  assert.equal(isValidDate('2024-02-29'), true);
  assert.equal(isValidDate('not a date'), false);
  assert.equal(isValidTagArray(['tag', ' two ']), true);
  assert.equal(isValidTagArray(['']), false);
  assert.equal(isValidTagArray(['x'.repeat(31)]), false);
  assert.equal(isValidRideArray([{ rideid: 7 }]), true);
  assert.equal(isValidRideArray([{ id: 7 }]), false);
  assert.equal(isValidRideArray({ rideid: 7 }), false);
  assert.equal(isValidYear(2024), true);
  assert.equal(isValidYear(999), false);
  assert.equal(isValidYear(10000), false);
});

test('parses boolean strings without coercing other values', () => {
  assert.equal(parseBoolean(true), true);
  assert.equal(parseBoolean(' TRUE '), true);
  assert.equal(parseBoolean(false), false);
  assert.equal(parseBoolean('False'), false);
  assert.equal(parseBoolean('yes'), undefined);
  assert.equal(parseBoolean(1), undefined);
});

test('converts common units and rounds numeric values', () => {
  assert.equal(convertCelsiusToFahrenheit(0), 32);
  assert.equal(convertMetersPerSecondToMilesPerHour(1), 2.23694);
  assert.equal(convertMetersToFeet(1), 3.28084);
  assert.equal(convertMetersToMiles(1609.344), 0.9999996906240001);
  assert.equal(roundValue(3.14159, 2), 3.14);
});

test('formats and shifts dates by calendar periods', () => {
  const date = new Date(2024, 5, 15, 12, 34, 56);
  assert.equal(formatDateTimeYYYYMMDDHHmmss(date), '2024-06-15 12:34:56');

  const sixMonthsEarlier = new Date(getSixMonthsEarlier(date));
  assert.equal(sixMonthsEarlier.getFullYear(), 2023);
  assert.equal(sixMonthsEarlier.getMonth(), 11);
  assert.equal(sixMonthsEarlier.getDate(), 15);
  assert.equal(sixMonthsEarlier.getHours(), 0);

  const twelveMonthsEarlier = new Date(getTwelveMonthsEarlier(date));
  assert.equal(twelveMonthsEarlier.getFullYear(), 2023);
  assert.equal(twelveMonthsEarlier.getMonth(), 5);
  assert.equal(twelveMonthsEarlier.getDate(), 15);

  const fiveYearsEarlier = new Date(getFiveYearsEarlier(date));
  assert.equal(fiveYearsEarlier.getFullYear(), 2019);
  assert.equal(fiveYearsEarlier.getMonth(), 5);
  assert.equal(fiveYearsEarlier.getDate(), 15);
  assert.equal(new Date(getRoundedCurrentDateISO()).getHours(), 0);
});

test('calculates rolling averages for max/min and boundary windows', () => {
  assert.deepEqual(nSecondAverageMax([3, 9, 5], 2, 1, RollingAverageType.MAX), {
    metric_value: 7,
    startIndex: 1,
    period: 2,
  });
  assert.deepEqual(nSecondAverageMax([3, 9, 5], 2, 1, RollingAverageType.MIN), {
    metric_value: 6,
    startIndex: 0,
    period: 2,
  });
});

test('compresses and inflates typed arrays and rejects invalid buffer sizes', () => {
  const ints = compress([1, 256, 65535], Uint16Array);
  assert.deepEqual(decompressIntBuffer(ints), [1, 256, 65535]);
  assert.deepEqual(decompressIntBuffer(null), []);

  const floats = compress([1.5, -2.25], Float32Array);
  assert.deepEqual(decompressFloatBuffer(floats), [1.5, -2.25]);
  assert.deepEqual(decompressFloatBuffer(undefined), []);
  assert.deepEqual(inflateSync(floats), Buffer.from(new Float32Array([1.5, -2.25]).buffer));
  assert.throws(() => decompressIntBuffer(deflateSync(Buffer.from([1]))), /multiple of 2/);
  assert.throws(() => decompressFloatBuffer(deflateSync(Buffer.from([1, 2]))), /multiple of 4/);
});

test('converts Strava activity and segment values to imperial units', () => {
  assert.equal(removeTrailingZ('2024-01-01T12:00:00Z'), '2024-01-01T12:00:00');
  assert.equal(removeTrailingZ('local time'), 'local time');
  assert.equal(removeTrailingZ(null), '');

  const activity = convertToImperial({
    start_date_local: '2024-01-01T12:00:00Z',
    distance: 1609.344,
    average_speed: 1,
    max_speed: 2,
    average_cadence: null,
    average_heartrate: 120,
    max_heartrate: 180,
    name: 'Ride',
    average_watts: 200,
    max_watts: 500,
    gear_id: 'bike',
    id: 10,
    total_elevation_gain: 100,
    moving_time: 60,
    weighted_average_watts: 190,
    type: 'Ride',
  });
  assert.equal(activity.start_date_local, '2024-01-01T12:00:00');
  assert.equal(activity.distance, '1.0');
  assert.equal(activity.average_speed, '2.2');
  assert.equal(activity.average_cadence, '0');
  assert.equal(activity.id, 10);
  assert.equal(getLocalRideStartDate({
    start_date: '2027-01-01T00:30:00Z',
    start_date_local: '2027-01-01T00:30:00Z',
    utc_offset: -8 * 60 * 60,
  }), '2026-12-31T16:30:00');
  assert.equal(getLocalRideStartDate({
    start_date_local: '2026-12-31T16:30:00Z',
  }), '2026-12-31T16:30:00');

  const segment = convertSegmentToImperial({
    id: 1,
    name: 'Climb',
    distance: 1609.344,
    average_grade: 5,
    maximum_grade: 10,
    elevation_high: 100,
    elevation_low: 20,
    start_latlng: [10, 20],
    end_latlng: [30, 40],
    climb_category: 2,
    starred_date: null,
    pr_time: 60,
  });
  assert.equal(segment.start_latitude, 10);
  assert.equal(segment.start_longitude, 20);
  assert.equal(segment.end_latitude, 30);
  assert.equal(segment.end_longitude, 40);
  assert.equal(segment.pr_date, '');

  const effort = convertSegmentEffortToImperial({
    segment: { id: 1 },
    activity: { id: 2 },
    id: 3,
    elapsed_time: 10,
    moving_time: 9,
    start_date_local: '2024-01-01Z',
    distance: 1000,
    start_index: 4,
    end_index: 8,
    average_cadence: 80,
    average_watts: 200,
    average_heartrate: 120,
    max_heartrate: 150,
  });
  assert.equal(effort.segmentid, 1);
  assert.equal(effort.stravaid, 2);
  assert.equal(effort.effortid, 3);
  assert.equal(effort.start_date, '2024-01-01');

  assert.deepEqual(convertSegmentToUpdateCount({
    id: 4,
    total_elevation_gain: 100,
    effort_count: 5,
    athlete_count: 2,
  }), {
    id: 4,
    total_elevation_gain: '328',
    total_effort_count: 5,
    athlete_count: 2,
    effort_count: 0,
  });
  assert.equal(allValuesDefined({ id: 1, name: 'Ride' }, 'ride'), true);
  assert.equal(allValuesDefined({ id: 1, name: null }, 'ride'), false);
});
