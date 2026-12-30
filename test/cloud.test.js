const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const createStore = require('../cloud');

// Model create-only writes, ETag checks and immutable recordings without a real token.
function memoryBlob() {
  const files = new Map();
  class BlobPreconditionFailedError extends Error {}
  return {
    BlobPreconditionFailedError,
    async get(name, options) {
      assert.equal(options.useCache, false);
      assert.equal(options.access, 'private');
      const file = files.get(name);
      return file ? { stream: new Response(file.body).body, blob: { etag: file.etag } } : null;
    },
    async put(name, body, options) {
      assert.equal(options.access, 'private');
      const current = files.get(name);
      if (current && !options.ifMatch) throw new Error('Already exists');
      if (options.ifMatch !== current?.etag) throw new BlobPreconditionFailedError();
      files.set(name, { etag: String(Number(current?.etag || 0) + 1), body });
    },
    async del(name) { files.delete(name); }
  };
}

test('four stations racing and a duplicate keep exactly one row per person', async () => {
  const store = createStore(memoryBlob());
  const results = await Promise.all(['a', 'b', 'c', 'd', 'a'].map((employeeId, id) =>
    store.append({ employeeId, id, filename: id + '.wav', mimeType: 'audio/wav' }, Buffer.from([id]))));
  const { rows } = await store.snapshot();
  assert.equal(results.filter(Boolean).length, 4);
  assert.deepEqual(rows.map(r => r.order), [1, 2, 3, 4]);
  assert.equal(new Set(rows.map(r => r.employeeId)).size, 4);
  for (const row of rows) assert.equal((await store.read('uploads/' + row.filename)).data[0], row.id);
});

test('Vercel uses browser capture, persisted scoring and playback', async t => {
  process.env.VERCEL = '1';
  process.env.BLOB_READ_WRITE_TOKEN = 'fake';
  const blob = memoryBlob();
  require.cache[require.resolve('../cloud')].exports = () => createStore(blob);
  const server = require('../api/handler').listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const api = path => fetch(url + path);
  assert.deepEqual((await (await api('/api/audio-devices')).json()).map(d => d.backend), ['browser']);
  assert.equal((await api('/api/checkins/events')).status, 204);
  assert.equal((await api('/extras/Seeed-Spark-500.wav')).status, 404);
  const roster = () => api('/api/employees?details=1');
  const bundledRoster = await (await roster()).json();
  assert.equal(bundledRoster.employees.length, 556);
  assert.equal(bundledRoster.preview, undefined);
  assert.deepEqual(await (await api('/api/checkins')).json(), []);
  await blob.put('employees.md', 'invalid', {access:'private'});
  assert.equal((await roster()).status, 503);
  await blob.put('employees.md', '- A | Test | Demo', {access:'private', ifMatch:'1'});
  const employees = await (await api('/api/employees')).json();
  assert.equal(employees[0].id, 'A');
  assert.deepEqual(await (await roster()).json(), {employees});
  const form = new FormData();
  form.set('employeeId', 'A'); form.set('station', '2');
  const submit = () => fetch(url + '/api/checkins', {method:'POST', body:form});
  function setAudio(duration, signal) {
    const rate = 48000;
    const audio = Buffer.alloc(44 + rate * 2 * duration);
    audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4);
    audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16);
    audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(rate, 24);
    audio.writeUInt32LE(rate * 2, 28); audio.writeUInt16LE(2, 32);
    audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
    for (let i = 0; i < rate * duration; i++) {
      audio.writeInt16LE(Math.round(signal(i / rate) * 32767), 44 + i * 2);
    }
    form.set('audio', new Blob([audio], {type:'audio/wav'}), 'take.wav');
  }
  const tone = (t, hz) => Math.sin(2 * Math.PI * t * hz);
  const varied = t => (.16 + .08 * tone(t, 2)) * tone(t, Math.floor(t * 2) % 2 ? 720 : 180);
  for (const [duration, signal, code] of [
    [1, varied, 'TOO_SHORT'],
    [10, t => t < .4 ? varied(t) : 0, 'TOO_SHORT'],
    [5, t => (.18 + .09 * tone(t, 3)) * tone(t, 330), 'MONOTONE']
  ]) {
    setAudio(duration, signal);
    const response = await submit();
    assert.equal(response.status, 422);
    assert.equal((await response.json()).code, code);
  }
  assert.deepEqual(await (await api('/api/checkins')).json(), []);
  setAudio(5, varied);
  const accepted = await submit();
  assert.equal(accepted.status, 201);
  const {score} = await accepted.json();
  assert.ok(score > 70 && score <= 100, `Expected a high ordinary score, got ${score}`);
  assert.equal((await submit()).status, 409);
  const [record] = await (await api('/api/checkins')).json();
  assert.equal(record.order, 1);
  assert.equal(record.employee.name, 'Test');
  const recording = await (await api('/audio/' + record.filename)).arrayBuffer();
  assert.equal(Buffer.from(recording).toString('ascii', 0, 4), 'RIFF');
});
