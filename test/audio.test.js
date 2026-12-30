const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

// Run a temporary server with fake drivers so tests never open the actual mic or sign anyone in.
test('desktop input, scoring and ALSA fallback', { skip: process.platform !== 'linux', timeout: 10000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-'));
  const write = (name, content) => fs.writeFileSync(path.join(root, name), content, { mode: 0o700 });
  fs.copyFileSync(path.resolve(__dirname, '../server.js'), path.join(root, 'server.js'));
  fs.copyFileSync(path.resolve(__dirname, '../roster.js'), path.join(root, 'roster.js'));
  const extras = path.resolve(__dirname, '../extras');
  const haveAudio = fs.existsSync(path.join(extras, 'Seeed-Spark-500.wav'));
  if (haveAudio) fs.symlinkSync(extras, path.join(root, 'extras'), 'dir');
  write('employees.md', '- test | Test | Demo\n- spark | Spark | Demo\n- reverse | Reverse | Demo\n- fourth | Fourth | Demo\n');
  write('pactl', `#!/bin/sh
if [ "$1" = get-default-source ]; then echo usb; exit; fi
echo 'Source #1
  Name: output.monitor
  Monitor of Sink: output
Source #2
  Name: internal
  Description: 内置
  Monitor of Sink: n/a
Source #3
  Name: usb
  Description: USB Mic
  Monitor of Sink: n/a'
`);
  write('parec', `#!/bin/sh
if [ "$1" = --version ]; then echo parec; exit; fi
[ "$2" = usb ] && exec /bin/cat sample.pcm
exit 1
`);
  write('arecord', `#!/bin/sh
if [ "$1" = -l ]; then echo 'card 0: Test, device 0: Input'; exit; fi
echo 'audio open error: Device or resource busy' >&2
exit 1
`);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: { PATH: root, NODE_PATH: path.resolve(__dirname, '../node_modules'), PORT: '0' }
  });
  t.after(() => {
    child.kill();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const [message] = await once(child.stdout, 'data');
  const url = message.toString().match(/http:\/\/localhost:\d+/)[0];
  for (const ext of ['mp3', 'wav']) {
    if (!fs.existsSync(path.join(extras, 'Seeed-Spark-500.' + ext))) continue;
    const response = await fetch(url + '/extras/Seeed-Spark-500.' + ext, { headers: { Range: 'bytes=0-63' } });
    assert.equal(response.status, 206);
    assert.match(response.headers.get('content-type'), /^audio\//);
    assert.equal((await response.arrayBuffer()).byteLength, 64);
  }
  assert.equal((await fetch(url + '/extras/missing.mp3')).status, 404);
  const devices = async () => (await fetch(url + '/api/audio-devices')).json();
  const post = (route, body) => fetch(url + '/api/capture/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  async function record(deviceId) {
    const start = await post('start', { deviceId, station: 1 });
    assert.equal(start.status, 200);
    const { captureId } = await start.json();
    while (!(await (await fetch(url + '/api/capture/' + captureId + '/level')).json()).ended) {
      await delay(10);
    }
    return post('stop', { captureId });
  }

  const inputs = await devices();
  assert.deepEqual(inputs.map(d => d.id), ['usb', 'internal', 'browser-default']);
  assert.match(inputs[0].label, /系统默认.*USB Mic/);

  const samples = Buffer.alloc(44100 * 2);
  write('sample.pcm', samples);
  const silent = await record('usb');
  assert.equal(silent.status, 422);
  assert.match((await silent.json()).error, /静音/);

  const varied = Buffer.alloc(44100 * 2 * 4);
  let phase = 0;
  for (let i = 0; i < varied.length / 2; i++) {
    const seconds = i / 44100;
    phase += 2 * Math.PI * (Math.floor(seconds * 2) % 2 ? 240 : 930) / 44100;
    const amplitude = .12 + .08 * Math.sin(2 * Math.PI * 3 * seconds);
    varied.writeInt16LE(Math.round(Math.sin(phase) * amplitude * 32767), i * 2);
  }
  write('sample.pcm', varied);
  const take = await (await record('usb')).json();
  assert.equal(take.durationMs, 4000);
  const wav = Buffer.from(take.audioBase64, 'base64');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  const form = new FormData();
  form.append('audio', new Blob([wav], { type: 'audio/wav' }), 'voice.wav');
  form.append('employeeId', 'test');
  form.append('station', '1');
  const result = await fetch(url + '/api/checkins', { method: 'POST', body: form });
  assert.equal(result.status, 201);
  const row = await result.json();
  assert.ok(row.score > 70 && row.score <= 100);

  if (haveAudio) {
    const spark = fs.readFileSync(path.resolve(__dirname, '../extras/Seeed-Spark-500.wav'));
    const reversed = Buffer.from(spark);
    reversed.subarray(44).reverse().swap16();
    async function submit(id, audio) {
      form.set('employeeId', id);
      form.set('audio', new Blob([audio], { type: 'audio/wav' }), 'voice.wav');
      const response = await fetch(url + '/api/checkins', { method: 'POST', body: form });
      assert.equal(response.status, 201);
      return response.json();
    }
    assert.equal((await submit('spark', spark)).score, 500);
    assert.ok((await submit('reverse', reversed)).score <= 100);
    await submit('fourth', wav);
    const board = await (await fetch(url + '/api/checkins')).json();
    assert.equal(board.length, 4);
    assert.deepEqual(board.filter(r => r.melodyBonus).map(r => r.employeeId), ['spark']);
    assert.equal(board.find(r => r.employeeId === 'spark').score, 500);
  }

  fs.unlinkSync(path.join(root, 'parec'));
  assert.equal((await devices())[0].driver, 'arecord');
  const busy = await record('hw:0,0');
  assert.equal(busy.status, 409);
  assert.match((await busy.json()).error, /占用/);
});
