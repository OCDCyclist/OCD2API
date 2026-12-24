const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const {
  getFilenameFromPath,
  getSortedPropertyNames,
  writeActivityFile,
} = require('../utility/fileUtilities');

test('writes a JSON activity file and exposes path/property helpers', async (t) => {
  const riderId = 987654;
  const rideId = Date.now();
  const filePath = await writeActivityFile(riderId, rideId, 123, { rideid: rideId });
  t.after(async () => {
    await fs.promises.unlink(filePath);
  });

  assert.match(filePath, new RegExp(`activity-${riderId}-${rideId}-123\\.json$`));
  assert.deepEqual(JSON.parse(await fs.promises.readFile(filePath, 'utf-8')), { rideid: rideId });
  assert.equal(getSortedPropertyNames({ z: 1, a: 2 }), 'a,z');
  assert.equal(getSortedPropertyNames(null), '');
  assert.equal(getSortedPropertyNames('string'), '');
  assert.equal(getFilenameFromPath('/some/path/activity.json'), 'activity.json');
});

test('wraps file-system failures with a useful message', async (t) => {
  const originalWriteFile = fs.promises.writeFile;
  fs.promises.writeFile = async () => {
    throw new Error('disk full');
  };
  t.after(() => {
    fs.promises.writeFile = originalWriteFile;
  });

  await assert.rejects(
    writeActivityFile(987654, Date.now(), 124, {}),
    /Failed to write file: disk full/
  );
});
