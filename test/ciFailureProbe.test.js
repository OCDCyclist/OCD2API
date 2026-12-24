const assert = require('node:assert/strict');
const test = require('node:test');

test('intentional CI failure probe', () => {
  assert.fail('Intentional failure to verify the required CI check');
});
