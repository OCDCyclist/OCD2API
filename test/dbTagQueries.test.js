const assert = require('node:assert/strict');
const test = require('node:test');
const { addTag, assignTags, getTags, removeTag } = require('../db/dbTagQueries.ts');

const createFastify = (query) => ({ pg: { query } });

test('gets tags, including an empty result, and wraps query failures', async () => {
  let rows = [{ name: 'commute' }];
  const fastify = createFastify(async () => ({ rows }));
  assert.deepEqual(await getTags(fastify, 7), rows);
  rows = [];
  assert.deepEqual(await getTags(fastify, 7), []);
  await assert.rejects(
    getTags(createFastify(async () => { throw new Error('offline'); }), 7),
    /Database error getTags.*offline/,
  );
  await assert.rejects(getTags(fastify, '7'), /riderId must be an integer/);
});

test('validates and upserts tags', async () => {
  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [{ tagid: 1, name: 'commute' }] };
  });
  const result = await addTag(fastify, 7, 'commute', 'Daily ride');
  assert.deepEqual(result.rows, [{ tagid: 1, name: 'commute' }]);
  assert.deepEqual(calls[0][1], [7, 'commute', 'Daily ride']);

  await assert.rejects(addTag(fastify, 7, ' ', 'Daily ride'), /Tag name/);
  await assert.rejects(addTag(fastify, 7, 'commute', ''), /Tag description/);
  await assert.rejects(
    addTag(createFastify(async () => { throw new Error('offline'); }), 7, 'commute', 'Daily ride'),
    /Database error addTag.*offline/,
  );
});

test('removes tags with the expected not-found and success responses', async () => {
  const results = [
    { rowCount: 0, rows: [] },
    { rowCount: 1, rows: [{ tagid: 1, name: 'commute' }] },
  ];
  const fastify = createFastify(async () => results.shift());
  assert.deepEqual(await removeTag(fastify, 7, 'commute'), {
    statusCode: 404,
    message: 'Tag not found for deletion',
    details: { riderId: 7, name: 'commute' },
  });
  assert.deepEqual(await removeTag(fastify, 7, 'commute'), {
    statusCode: 200,
    message: 'Tag deleted successfully',
    details: { tagid: 1, name: 'commute' },
  });
  await assert.rejects(removeTag(fastify, 7, ''), /Tag name/);
  await assert.rejects(
    removeTag(createFastify(async () => { throw new Error('offline'); }), 7, 'commute'),
    /Database error in removeTag.*offline/,
  );
});

test('validates tag assignments and forwards valid values', async () => {
  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [{ success: true }] };
  });
  assert.deepEqual(await assignTags(fastify, 7, 11, 12, ['commute']), {
    rows: [{ success: true }],
  });
  assert.deepEqual(calls[0][1], [7, 11, 12, ['commute']]);

  await assert.rejects(assignTags(fastify, '7', 11, 12, ['commute']), /riderId/);
  await assert.rejects(assignTags(fastify, 7, '11', 12, ['commute']), /locationId/);
  await assert.rejects(assignTags(fastify, 7, 11, 12, ['']), /tag names are invalid/);
  await assert.rejects(
    assignTags(createFastify(async () => { throw new Error('offline'); }), 7, 11, 12, ['commute']),
    /Database error assigning tags.*offline/,
  );
});
