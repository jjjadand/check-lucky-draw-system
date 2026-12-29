const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const DATA_DIR = path.join(ROOT, 'data');
const CHECKINS_FILE = path.join(DATA_DIR, 'checkins.json');
const MINIMUM_SCORE = Number(process.env.MINIMUM_SCORE || 45);
const onVercel = process.env.VERCEL === '1' || !!process.env.VERCEL_ENV;
const cloud = onVercel ? require('./cloud')() : null;
if (!cloud) for (const dir of [UPLOAD_DIR, DATA_DIR]) fs.mkdirSync(dir, { recursive: true });

const { readEmployees } = require('./roster');
function loadCheckins() {
  if (!fs.existsSync(CHECKINS_FILE)) return [];
  return JSON.parse(fs.readFileSync(CHECKINS_FILE, 'utf8'));
}
function saveCheckins(rows) { fs.writeFileSync(CHECKINS_FILE, JSON.stringify(rows, null, 2)); }
const storageMissing = cloud && !process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID;
const storageNotice = '请为 Vercel 项目连接 Private Blob 并重新部署';
async function getRoster() {
  if (!cloud) return { employees: readEmployees() };
  const roster = storageMissing ? null : await cloud.read('employees.md');
  if (roster) return { employees: readEmployees(roster.data.toString()) };
  return {
    employees: readEmployees(fs.readFileSync(path.join(__dirname, 'employees.md'), 'utf8')),
    preview: storageMissing ? storageNotice : '请在 Private Blob 根目录上传正式名单 employees.md'
  };
}
async function getRows() {
  return cloud ? (await cloud.snapshot()).rows : loadCheckins();
}
function appendLocal(record, audio) {
  const rows = loadCheckins();
  if (rows.some(row => row.employeeId === record.employeeId)) return null;
  const order = rows.length + 1;
  rows.push({ ...record, order, special: [66, 88, 100].includes(order) ? order : null });
  fs.writeFileSync(path.join(UPLOAD_DIR, record.filename), audio);
  saveCheckins(rows);
  return rows;
}
function scoreInput(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}
function calculateScore(input) {
  const energy = scoreInput(input.energy);
  const frequency = scoreInput(input.frequencyVariation);
  const timbre = scoreInput(input.timbreComplexity);
  const activeRatio = scoreInput(input.activeRatio);
  const duration = Math.max(0, Math.min(1, Number(input.durationMs || 0) / 15000));
  // Energy, movement and timbre make up the musicality score. A short take still gets credit.
  const raw = (energy * 0.30 + frequency * 0.25 + timbre * 0.25 + activeRatio * 0.15 + duration * 0.05) * 100;
  return Math.round(raw * 10) / 10;
}
function applyScoreCap(rows) {
  const pool = rows.reduce((sum, row) => sum + Number(row.rawScore || 0), 0);
  // The fixed melody award counts towards the pool but keeps its full value.
  // Keeping the pool explicit lets the UI show the exact cap basis.
  const cap = rows.length >= 4 ? pool * 0.3 : Infinity;
  return rows.map(row => ({
    ...row,
    score: row.melodyBonus ? 500 : Math.round(Math.min(Number(row.rawScore || 0), cap) * 10) / 10,
    scorePool: Math.round(pool * 10) / 10
  }));
}

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 } });
const captures = new Map();
app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(ROOT, 'public')));

function audioCommand(command, args) {
  try {
    return execFileSync(command, args, {
      env: { ...process.env, LC_ALL: 'C' },
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500
    });
  } catch {
    return '';
  }
}

function localAudioDevices() {
  const devices = [];
  // The desktop audio server often holds the ALSA hardware open, even when idle.
  if (audioCommand('parec', ['--version'])) {
    const sources = audioCommand('pactl', ['list', 'sources']);
    const defaultId = audioCommand('pactl', ['get-default-source']).trim()
      || audioCommand('pactl', ['info']).match(/^Default Source: (.+)$/m)?.[1];
    for (const block of sources.split(/^Source #\d+/m)) {
      const id = block.match(/^\s*Name:\s*(\S+)/m)?.[1];
      const monitor = block.match(/^\s*Monitor of Sink:\s*(\S+)/m)?.[1];
      if (!id || id.endsWith('.monitor') || (monitor && monitor !== 'n/a')) continue;
      const description = block.match(/^\s*Description:\s*(.+)$/m)?.[1] || id;
      const label = id === defaultId ? '系统默认 · ' + description : description;
      const device = { id, label, backend: 'local', driver: 'parec' };
      if (id === defaultId) devices.unshift(device);
      else devices.push(device);
    }
  }
  if (devices.length) return devices;

  for (const line of audioCommand('arecord', ['-l']).split(/\r?\n/)) {
    const match = line.match(/^card\s+(\d+):\s*([^,]+).*device\s+(\d+):\s*([^,\[]+)/i);
    if (match) devices.push({ id: 'hw:' + match[1] + ',' + match[3], label: match[2].trim() + ' · ' + match[4].trim(), backend: 'local', driver: 'arecord' });
  }
  return devices;
}
function parseWav(buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12; let dataStart = -1; let dataSize = 0; let sampleRate = 44100; let channels = 1; let bits = 16;
  while (offset + 8 <= buffer.length) { const id = buffer.toString('ascii', offset, offset + 4); const size = buffer.readUInt32LE(offset + 4); if (id === 'fmt ') { channels = buffer.readUInt16LE(offset + 10); sampleRate = buffer.readUInt32LE(offset + 12); bits = buffer.readUInt16LE(offset + 22); } if (id === 'data') { dataStart = offset + 8; dataSize = Math.min(size, buffer.length - dataStart); break; } offset += 8 + size + (size % 2); }
  if (dataStart < 0 || bits !== 16) return null;
  const totalFrames = Math.floor(dataSize / (channels * 2)); const samples = new Float32Array(totalFrames); for (let i = 0; i < totalFrames; i++) { let sum = 0; for (let ch = 0; ch < channels; ch++) sum += buffer.readInt16LE(dataStart + (i * channels + ch) * 2) / 32768; samples[i] = sum / channels; }
  return { samples, sampleRate, channels };
}
function makeWav(samples, sampleRate) { const bytes = Buffer.alloc(44 + samples.length * 2); bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVE', 8); bytes.write('fmt ', 12); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples.length * 2, 40); for (let i = 0; i < samples.length; i++) bytes.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2); return bytes; }
function pcmToWav(buffer, sampleRate = 44100) { const samples = new Float32Array(Math.floor(buffer.length / 2)); for (let i = 0; i < samples.length; i++) samples[i] = buffer.readInt16LE(i * 2) / 32768; return makeWav(samples, sampleRate); }
// Seeed Spark lead, in quarter-second steps. Rests here are held notes.
const sparkNotes = [
  76, 81, 85, null, 83, 76, null, 80,
  78, 85, null, 88, 83, null, 81, 85,
  86, null, 81, 78, 83, 86, null, 90,
  88, 83, 80, null, 85, 83, 81
];
function matchesSpark(samples, rate) {
  if (rate < 8000 || rate > 192000 || samples.length < rate * 7.5 || samples.length > rate * 16) return false;
  const tones = [...new Set(sparkNotes.filter(Boolean))].map(note => ({
    note, coeff: 2 * Math.cos(2 * Math.PI * 440 * 2 ** ((note - 69) / 12) / rate)
  }));
  // Goertzel power in 80 ms windows. Relative power tolerates different mic gains.
  const size = Math.round(rate * 0.08);
  const peaks = [];
  for (let frame = 0; ; frame++) {
    const start = Math.round(frame * rate / 20);
    if (start + size > samples.length) break;
    let energy = 0;
    for (let i = start; i < start + size; i++) energy += samples[i] ** 2;
    let peak = 0;
    let best = energy * size * 0.035;
    if (energy > size * 0.000001) {
      for (const { note, coeff } of tones) {
        let a = 0, b = 0;
        for (let i = start; i < start + size; i++) {
          const next = samples[i] + coeff * a - b;
          b = a;
          a = next;
        }
        const power = a * a + b * b - coeff * a * b;
        if (power > best) { peak = note; best = power; }
      }
    }
    peaks.push(peak);
  }
  // Scan for the phrase anywhere in the take. Require two matching windows
  // per note and allow up to four notes to be lost in room noise.
  for (let offset = 0; offset + 150 < peaks.length; offset++) {
    let missed = 0;
    for (const [step, note] of sparkNotes.entries()) {
      if (!note) continue;
      const pos = offset + step * 5;
      let hits = 0;
      for (let i = pos; i < pos + 4; i++) if (peaks[i] === note) hits++;
      if (hits < 2 && ++missed > 4) break;
    }
    if (missed <= 4) return true;
  }
  return false;
}
function analyzeWavAudio(buffer) {
  const wav = parseWav(buffer); if (!wav) return null; const { samples, sampleRate } = wav; const frame = Math.max(256, Math.floor(sampleRate * .025)); const hop = Math.floor(frame / 2); const rms = []; const zcr = [];
  for (let i = 0; i + frame < samples.length; i += hop) { let power = 0; let crossings = 0; for (let j = 0; j < frame; j++) { const sample = samples[i + j]; power += sample * sample; if (j && (sample >= 0) !== (samples[i + j - 1] >= 0)) crossings++; } rms.push(Math.sqrt(power / frame)); zcr.push(crossings / frame); }
  const peak = Math.max(...rms, .001); const threshold = Math.max(.012, peak * .16); const active = rms.map(value => value > threshold); let first = active.findIndex(Boolean); let last = active.length - 1 - [...active].reverse().findIndex(Boolean); if (first < 0) { first = 0; last = Math.max(0, rms.length - 1); }
  const activeValues = rms.filter((_, index) => active[index]); const avg = activeValues.reduce((a, b) => a + b, 0) / (activeValues.length || 1); const variation = zcr.slice(first, last + 1); const zMean = variation.reduce((a, b) => a + b, 0) / (variation.length || 1); const zVar = Math.sqrt(variation.reduce((a, b) => a + (b - zMean) ** 2, 0) / (variation.length || 1)); const pad = Math.floor(sampleRate * .08); const start = Math.max(0, first * hop - pad); const end = Math.min(samples.length, (last + 1) * hop + pad); const trimmed = samples.slice(start, end);
  // A lightweight backend noise gate. It removes quiet samples while retaining musical transients.
  const highAlpha = 1 / (1 + 2 * Math.PI * 90 / sampleRate); const lowAlpha = 1 / (1 + (2 * Math.PI * 9200 / sampleRate) ** -1); let highState = 0; let previous = 0; let lowState = 0;
  for (let i = 0; i < trimmed.length; i++) { const high = highAlpha * (highState + trimmed[i] - previous); previous = trimmed[i]; highState = high; lowState += lowAlpha * (high - lowState); trimmed[i] = Math.abs(lowState) < threshold * .45 ? lowState * .12 : lowState; }
  return { melodyBonus: matchesSpark(samples, sampleRate), buffer: makeWav(trimmed, sampleRate), durationMs: Math.min(15000, trimmed.length / sampleRate * 1000), energy: Math.min(1, avg * 7), frequencyVariation: Math.min(1, zVar * 28 + zMean * 1.5), timbreComplexity: Math.min(1, (peak / Math.max(avg, .001) - 1) / 7 + zMean * 2), activeRatio: active.filter(Boolean).length / Math.max(1, active.length) };
}

const route = handler => (req, res, next) => handler(req, res).catch(next);
app.use(['/api', '/audio'], (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
app.get('/api/employees', route(async (req, res) => {
  const roster = await getRoster();
  if (!roster.employees.length) return res.status(503).json({ error: '名单为空，请检查 employees.md 格式' });
  res.json(req.query.details === '1' ? roster : roster.employees);
}));
// Notify other terminals after a successful save. No employee data in the stream.
const checkinListeners = new Set();
app.get('/api/checkins/events', (req, res) => {
  if (cloud) return res.status(204).end();
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no'
  });
  checkinListeners.add(res);
  res.write(`data: ${loadCheckins().length}\n\n`);
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
  res.on('close', () => {
    clearInterval(heartbeat);
    checkinListeners.delete(res);
  });
});
app.use(['/api/checkins', '/api/stations', '/audio'], (req, res, next) => {
  if (storageMissing) return res.status(503).json({ error: storageNotice });
  next();
});
app.get('/api/checkins', route(async (req, res) => {
  const saved = await getRows();
  const roster = saved.length ? (await getRoster()).employees : [];
  const employees = new Map(roster.map(person => [person.id, person]));
  const rows = applyScoreCap(saved).map(row => ({ ...row, employee: employees.get(row.employeeId) || { id: row.employeeId, name: row.employeeName, department: '' } }));
  res.json(rows.sort((a, b) => a.order - b.order));
}));
app.get('/api/stations', route(async (req, res) => {
  const rows = await getRows();
  res.json([1, 2, 3, 4].map(id => {
    const last = rows.filter(row => row.station === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return { id, state: last ? 'ready' : 'ready', lastCheckin: last || null };
  }));
}));
app.get('/api/audio-devices', (req, res) => {
  const devices = cloud ? [] : localAudioDevices();
  devices.push({ id: 'browser-default', label: '浏览器默认麦克风', backend: 'browser', driver: 'browser' });
  res.set('Cache-Control', 'no-store').json(devices);
});
const RATE = 44100;
const MAX_BYTES = RATE * 2 * 15;

function endRecording(capture) {
  if (capture.closed || capture.stopping) return;
  capture.stopping = true;
  capture.child.kill('SIGINT');
  setTimeout(() => {
    if (!capture.closed) capture.child.kill('SIGKILL');
  }, 1000).unref();
}

app.post('/api/capture/start', (req, res) => {
  if (cloud) return res.status(400).json({ error: '请使用浏览器麦克风' });
  const device = localAudioDevices().find(item => item.id === req.body.deviceId);
  const station = Number(req.body.station);
  if (!device || ![1, 2, 3, 4].includes(station)) return res.status(400).json({ error: '请刷新麦克风列表后重试' });
  if ([...captures.values()].some(c => !c.closed && (c.station === station || c.device.id === device.id))) {
    return res.status(409).json({ error: '麦克风正在使用，请稍后再试' });
  }
  // Both drivers write mono signed 16-bit PCM. ALSA plug handles native device rates.
  const args = device.driver === 'parec'
    ? ['--device', device.id, '--raw', '--latency-msec=50', '--format=s16le', '--rate='+RATE, '--channels=1']
    : ['-D', 'plug'+device.id, '-f', 'S16_LE', '-r', String(RATE), '-c', '1', '-t', 'raw', '-'];
  const child = spawn(device.driver, args, {
    env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  const captureId = crypto.randomUUID();
  const capture = {station, device, child, chunks:[], bytes:0, level:0, updated:0};
  child.stderr.on('data', data => {
    if (/device or resource busy/i.test(data.toString())) capture.busy = true;
  });
  captures.set(captureId, capture);
  const deadline = setTimeout(() => endRecording(capture), 15000);
  capture.done = new Promise(resolve => {
    child.on('error', () => { capture.failed = true; });
    child.once('close', code => {
      clearTimeout(deadline);
      capture.closed = true;
      if (!capture.stopping && code !== 0) capture.failed = true;
      capture.expiry = setTimeout(() => captures.delete(captureId), 30000);
      resolve();
    });
  });
  child.stdout.on('data', data => {
    const chunk = data.subarray(0, MAX_BYTES - capture.bytes);
    if (!chunk.length) return;
    capture.chunks.push(chunk);
    capture.bytes += chunk.length;
    let power = 0;
    for (let i=0; i+1<chunk.length; i+=2) power += (chunk.readInt16LE(i)/32768)**2;
    capture.level = Math.min(1, Math.sqrt(2*power/chunk.length)*10);
    capture.updated = Date.now();
    if (capture.bytes >= MAX_BYTES) endRecording(capture);
  });
  res.json({ captureId, station, device: device.label });
});

app.get('/api/capture/:id/level', (req,res) => {
  const capture = captures.get(req.params.id);
  if (!capture) return res.status(404).json({error:'录音已过期'});
  res.set('Cache-Control','no-store').json({
    level:Date.now()-capture.updated < 400 ? capture.level : 0,
    ended:!!capture.closed
  });
});

app.post('/api/capture/stop', async (req,res) => {
  const capture = captures.get(req.body.captureId);
  if (!capture || capture.claimed) return res.status(404).json({error:'录音已结束'});
  capture.claimed = true;
  endRecording(capture);
  await capture.done;
  clearTimeout(capture.expiry);
  captures.delete(req.body.captureId);
  if (capture.busy) return res.status(409).json({ error: '麦克风被占用，请关闭占用程序或切换麦克风' });
  if (capture.failed || !capture.bytes) {
    return res.status(422).json({ error: '没有收到录音，请刷新设备列表或切换麦克风' });
  }
  if (capture.bytes < RATE / 10) return res.status(422).json({ error: '录音太短，请重新录制' });
  const pcm = Buffer.concat(capture.chunks);
  if (!pcm.some(byte => byte !== 0)) {
    return res.status(422).json({ error: '麦克风没有声音，请检查系统静音和输入音量' });
  }
  const buffer = pcmToWav(pcm, RATE);
  // /api/checkins processes this WAV once, after the user has reviewed it.
  res.json({ audioBase64: buffer.toString('base64'), mimeType:'audio/wav', durationMs:capture.bytes*500/RATE });
});
app.post('/api/checkins', upload.single('audio'), async (req, res) => {
  try {
    const { employees, preview } = await getRoster();
    if (preview) return res.status(503).json({ error: preview });
    const employee = employees.find(person => person.id === req.body.employeeId);
    const station = Number(req.body.station);
    if (!employee) return res.status(400).json({ error: '无效的签到人员' });
    if (![1, 2, 3, 4].includes(station)) return res.status(400).json({ error: '无效的签到台' });
    if (!req.file) return res.status(400).json({ error: '缺少录音文件' });

    const id = crypto.randomUUID();
    const backendAnalysis = req.file.mimetype === 'audio/wav' ? analyzeWavAudio(req.file.buffer) : null;
    const storedBuffer = backendAnalysis?.buffer || req.file.buffer;
    const extension = (req.file.mimetype || '').includes('wav') ? 'wav' : 'webm';
    const filename = `${id}.${extension}`;
    if (cloud && !backendAnalysis) return res.status(400).json({ error: '需要有效的 WAV 录音' });
    const metrics = backendAnalysis || req.body;
    const melodyBonus = backendAnalysis?.melodyBonus === true;
    const rawScore = melodyBonus ? 500 : calculateScore(metrics);
    if (rawScore < MINIMUM_SCORE) return res.status(422).json({ error: `声音丰富度不足（${rawScore.toFixed(1)} 分），请重新录制`, code: 'LOW_SCORE', score: rawScore, minimumScore: MINIMUM_SCORE });
    const row = {
      id, employeeId: employee.id, employeeName: employee.name, station,
      filename, mimeType: req.file.mimetype || 'audio/webm',
      durationMs: Math.min(15000, Number(metrics.durationMs || 0)),
      energy: scoreInput(metrics.energy), frequencyVariation: scoreInput(metrics.frequencyVariation),
      timbreComplexity: scoreInput(metrics.timbreComplexity), activeRatio: scoreInput(metrics.activeRatio),
      transform: req.body.transform || 'echo', rawScore, melodyBonus, createdAt: new Date().toISOString()
    };
    const rows = cloud ? await cloud.append(row, storedBuffer) : appendLocal(row, storedBuffer);
    if (!rows) return res.status(409).json({ error: '此人员已经完成签到' });
    for (const listener of checkinListeners) listener.write(`data: ${rows.length}\n\n`);
    const scored = applyScoreCap(rows).find(item => item.id === id);
    res.status(201).json({ ...scored, employee });
  } catch (error) {
    console.error(error); res.status(500).json({ error: '签到保存失败' });
  }
});
app.get('/audio/:filename', route(async (req, res) => {
  const filename = path.basename(req.params.filename);
  if (cloud) {
    if (!/^[a-f0-9-]{36}\.wav$/.test(filename)) return res.sendStatus(404);
    const audio = await cloud.read('uploads/' + filename);
    if (!audio) return res.sendStatus(404);
    return res.type('audio/wav').send(audio.data);
  }
  const file = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(file)) return res.sendStatus(404);
  res.sendFile(file);
}));
// Keep the full hidden track off the event network and out of the SPA fallback.
app.get('/extras/:filename', (req, res) => {
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  const tracks = ['Seeed-Spark-500.mp3', 'Seeed-Spark-500.wav'];
  if (cloud || !local || !tracks.includes(req.params.filename)) return res.sendStatus(404);
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(path.join(ROOT, 'extras', req.params.filename));
});
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error(error.message);
  res.status(503).json({ error: '数据读取失败，请检查存储配置' });
});
app.get('*', (req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));
module.exports = app;
if (require.main === module && !onVercel) {
  const server = app.listen(PORT, () => {
    console.log('签到服务已启动，请打开 http://localhost:' + server.address().port);
  });

  server.on('error', (error) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.error('端口 ' + PORT + ' 已被占用。若签到服务已启动，请直接打开 http://localhost:' + PORT);
    console.error('如需使用其他端口，可运行 PORT=' + (Number(PORT) === 3001 ? 3002 : 3001) + ' npm start');
    process.exitCode = 1;
  });
}
