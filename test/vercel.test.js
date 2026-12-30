const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

test('Vercel without Blob previews the official roster and refuses writes', async t => {
  process.env.VERCEL = '1';
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.BLOB_STORE_ID;
  const server = require('../api/handler').listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const api = (path, method = 'GET') => fetch('http://127.0.0.1:' + server.address().port + path, {method});
  const response = await api('/api/employees?details=1');
  assert.equal(response.status, 200);
  const { employees, preview } = await response.json();
  assert.match(preview, /Private Blob/);
  assert.equal(employees.length, 556);
  assert.equal(new Set(employees.map(person => person.department)).size, 50);
  assert.equal(new Set(employees.map(person => person.division)).size, 10);
  assert.equal(new Set(employees.map(person => person.id)).size, employees.length);
  assert.deepEqual(await (await api('/api/employees')).json(), employees);
  assert.equal((await api('/api/audio-devices')).status, 200);
  assert.equal((await api('/api/checkins/events')).status, 204);
  assert.equal((await api('/api/checkins')).status, 503);
  assert.equal((await api('/api/checkins', 'POST')).status, 503);
});
