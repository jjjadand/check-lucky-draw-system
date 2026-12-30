const $ = (id) => document.getElementById(id);
const icon = (name) => '<svg aria-hidden="true"><use href="/icons.svg#' + name + '"/></svg>';
const escapeHtml = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const station = Number(new URLSearchParams(location.search).get('terminal'));
const state = {
  station: [1, 2, 3, 4].includes(station) ? station : 1,
  employees: [],
  preview: '',
  synced: false,
  checkins: [],
  path: [],
  person: null,
  phase: 'idle',
  devices: [],
  take: null,
  capture: null,
  audioContext: null,
};
const categories = {
  CSG: 'network',
  GMO: 'briefcase-business',
  SCM: 'boxes',
  STU: 'circuit-board',
  PMD: 'brain-circuit',
  'IT && HR': 'users-round',
  COM: 'megaphone',
  FIN: 'chart-pie',
  SMG: 'globe',
  证券事务部: 'landmark',
};
const steps = ['部门', '小组', '姓名'];
const completed = (id) => state.checkins.some((row) => row.employeeId === id);
let toastTimer;
function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  toastTimer = setTimeout(() => ($('toast').textContent = ''), 3600);
}
async function request(url, options = {}) {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
    ...options,
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    const message = response.status === 404 ? '未找到服务接口，请检查 Vercel 部署' : '服务返回格式异常';
    throw Object.assign(new Error(message + '（HTTP ' + response.status + '）'), { status: response.status });
  }
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(data.error || '请求失败'), data, { status: response.status });
  return data;
}
const post = (url, body) =>
  request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const unique = (list) => [...new Set(list)];
function renderDirectory() {
  const level = state.path.length;
  $('steps').innerHTML = steps
    .map(
      (name, i) =>
        (i ? icon('chevron-right') : '') +
        '<button data-step="' +
        i +
        '" ' +
        (i >= level ? 'disabled' : '') +
        (i === level ? ' aria-current="step"' : '') +
        '><i>' +
        (i < level ? icon('check') : i + 1) +
        '</i>' +
        name +
        '</button>',
    )
    .join('');
  $('prompt').textContent = '选择' + steps[level];
  $('path').hidden = !level;
  $('trail').textContent = state.path.join('  /  ');
  const label = ['搜索部门或小组', '搜索小组', '搜索姓名或英文名'][level];
  $('nameSearch').placeholder = label;
  $('nameSearch').setAttribute('aria-label', label);
  $('nameSearch').value = '';
  renderGrid();
  $('grid').classList.remove('enter');
  requestAnimationFrame(() => $('grid').classList.add('enter'));
}

function renderGrid() {
  const grid = $('grid');
  const [division, group] = state.path;
  const level = state.path.length;
  const term = $('nameSearch').value.trim().toLowerCase();
  const matches = (value) => value.toLowerCase().includes(term);
  const members = state.employees.filter(
    (p) => (!division || p.division === division) && (!group || p.department === group),
  );
  grid.classList.toggle('people', level === 2);
  let choices;
  if (level === 2) {
    choices = members
      .filter((p) => matches(p.name))
      .map((p) => ({
        label: p.name,
        value: p.id,
        icon: completed(p.id) ? 'check' : 'user-round',
        done: completed(p.id),
      }));
  } else {
    const key = level === 0 ? 'division' : 'department';
    choices = unique(members.map((p) => p[key]))
      .map((label) => {
        const subset = members.filter((p) => p[key] === label);
        const groups = unique(subset.map((p) => p.department));
        return {
          label,
          value: label,
          icon: level ? 'users' : categories[label] || 'building-2',
          detail: level ? subset.length + ' 人' : groups.length + ' 组',
          groups,
        };
      })
      .filter((choice) => matches(choice.label) || choice.groups.some(matches));
  }
  grid.replaceChildren();
  for (const entry of choices) {
    const button = document.createElement('button');
    button.dataset.value = entry.value;
    button.disabled = !!entry.done;
    const picked = level === 2 && entry.value === state.person?.id;
    if (level === 2) button.setAttribute('aria-pressed', String(picked));
    button.innerHTML =
      '<span class="tile">' +
      icon(picked ? 'check' : entry.icon) +
      '</span><strong>' +
      escapeHtml(entry.label) +
      '</strong>' +
      (entry.done
        ? '<small>已签到</small>'
        : level === 2
          ? ''
          : '<small>' + entry.detail + '</small>' + icon('chevron-right'));
    grid.append(button);
  }
  if (!choices.length)
    grid.innerHTML =
      '<div class="empty">没有匹配的' + steps[level] + '<button data-clear>清空搜索</button></div>';
}

function navigate(path, focus = true) {
  state.path = path;
  state.person = null;
  renderDirectory();
  phase('idle');
  if (focus) {
    $('prompt').focus({ preventScroll: true });
    $('prompt').scrollIntoView({ block: 'nearest' });
  }
}
function directoryClick(event) {
  const button = event.target.closest('button');
  if (!button || button.disabled || state.phase !== 'idle') return;
  if (button.hasAttribute('data-clear')) {
    $('nameSearch').value = '';
    renderGrid();
    $('nameSearch').focus();
    return;
  }
  const value = button.dataset.value;
  if (state.path.length < 2) {
    navigate([...state.path, value]);
    return;
  }
  const person = state.employees.find((p) => p.id === value);
  if (!person || completed(value)) return;
  performer = performers[Math.floor(Math.random() * performers.length)];
  state.person = person;
  renderGrid();
  const picked = $('grid').querySelector('[aria-pressed="true"]');
  picked?.classList.add('just-picked');
  phase('idle');
  $('recordButton').focus({ preventScroll: true });
  $('studio').scrollIntoView({
    block: 'nearest',
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}

const divisionAliases = {
  AI与应用: 'PMD',
  工程与应用: 'STU',
  工程与研发: 'STU',
  品牌与社区: 'COM',
  商业与海外: 'SMG',
  信息与人才: 'IT && HR',
  财务与核算: 'FIN',
};
function renderAttendance(rows) {
  const checked = new Set(rows.map((row) => row.employeeId));
  const total = state.employees.length;
  const count = state.employees.filter((person) => checked.has(person.id)).length;
  const ratio = total ? count / total : 0;
  const percent = Math.round(ratio * 1000) / 10;
  $('attendanceArc').setAttribute('stroke-dashoffset', 1 - ratio);
  $('attendancePercent').textContent = percent + '%';
  $('attendanceCount').textContent = count;
  $('attendanceTotal').textContent = total;
  $('attendance').setAttribute('aria-valuenow', percent);
  $('attendance').setAttribute('aria-valuetext', `已签到 ${count} 人，共 ${total} 人，${percent}%`);
  $('totalCount').textContent = '已签到 ' + count + ' 人';
}
let syncing = false;
let syncPending = false;
async function sync() {
  if (syncing) {
    syncPending = true;
    return;
  }
  syncing = true;
  try {
    if (!state.employees.length || state.preview) {
      const result = await request('/api/employees?details=1');
      const { employees, preview = '' } = Array.isArray(result) ? { employees: result } : result;
      if (preview) {
        $('sync').className = '';
        $('sync').textContent = '示例名单';
        $('rosterNotice').hidden = false;
        $('rosterNotice').textContent = '仅供预览，当前为示例名单。' + preview + '。';
        if (preview === state.preview) return;
      }
      state.preview = preview;
      state.employees = employees;
      state.person = null;
      state.path = [];
      // Terminals can refresh their UI before the shared server restarts.
      for (const person of state.employees) {
        const key = person.division?.replaceAll(' ', '');
        if (Object.hasOwn(divisionAliases, key)) person.division = divisionAliases[key];
      }
      renderDirectory();
      $('rosterCount').textContent =
        unique(state.employees.map((p) => p.division)).length +
        ' 个部门 · ' +
        unique(state.employees.map((p) => p.department)).length +
        ' 个小组';
      phase('idle');
      if (preview) {
        $('attendanceTotal').textContent = employees.length;
        $('attendance').setAttribute('aria-valuetext', '示例名单，签到未开放');
        return;
      }
      $('rosterNotice').hidden = true;
    }
    const rows = await request('/api/checkins');
    if (rows.length !== state.checkins.length || rows.at(-1)?.id !== state.checkins.at(-1)?.id) {
      state.checkins = rows;
      if (state.phase === 'idle' && state.person && completed(state.person.id)) {
        state.person = null;
        phase('idle');
        notify('已在其他终端签到，请选择下一位');
      }
      if (state.path.length === 2) renderGrid();
      if ($('board').open && !player) renderBoard();
    }
    renderAttendance(rows);
    state.synced = true;
    $('rosterNotice').hidden = true;
    $('sync').textContent = '已同步';
    $('sync').className = 'online';
  } catch (error) {
    $('sync').className = '';
    $('sync').textContent = '连接中断';
    const message = error.status ? error.message : '连接失败';
    if (!state.employees.length) $('grid').textContent = '名单加载失败，' + message + '，正在重试…';
    else {
      $('rosterNotice').hidden = false;
      $('rosterNotice').textContent = '同步失败，' + message + '，正在重试…';
    }
  } finally {
    controls();
    syncing = false;
    if (syncPending) {
      syncPending = false;
      sync();
    }
  }
}

let scanning = false;
async function scan(user = false) {
  if (scanning || state.phase !== 'idle') return;
  scanning = true;
  $('refreshMics').disabled = $('micSelect').disabled = $('recordButton').disabled = true;
  try {
    const inputs = await request('/api/audio-devices');
    const devices = inputs.filter(
      (d) => d.backend !== 'browser' || navigator.mediaDevices?.getUserMedia || inputs.length === 1,
    );
    state.devices = devices;
    const picker = $('micSelect');
    picker.replaceChildren(...devices.map((device) => new Option(device.label, device.id)));
    const saved = localStorage.getItem('seeed-mic-id');
    if (devices.some((d) => d.id === saved)) picker.value = saved;
    picker.title = picker.selectedOptions[0]?.textContent || '';
    if (user) notify('麦克风列表已更新');
  } catch {
    state.devices = [];
    $('micSelect').replaceChildren(new Option('设备读取失败，请刷新', ''));
  } finally {
    scanning = false;
    controls();
  }
}
function controls() {
  const idle = state.phase === 'idle';
  $('directory').inert = !idle;
  $('openBoard').disabled = !idle || !state.synced;
  $('micSelect').disabled = $('refreshMics').disabled = !idle || scanning;
  $('recordButton').disabled =
    !state.synced ||
    !state.person ||
    scanning ||
    !state.devices.length ||
    !['idle', 'recording', 'review'].includes(state.phase);
}
// Keep one performer from name selection through recording, retries and the result.
const performers = ['seedSinger', 'duckDrummer', 'robotGuitar'];
let performer = performers[0];
function artist(id) {
  const graphic = $(id).content.firstElementChild.cloneNode(true);
  graphic.classList.add('musician');
  graphic.setAttribute('aria-hidden', 'true');
  return graphic;
}

// Scale only the short sound marks at the beak and antenna tips.
const band = $('band');
function drawBand(level = 0) {
  band.style.setProperty('--signal-size', 1 + 0.2 * Math.sqrt(level));
}
function showCrewCue(next, error) {
  const host = $('identity');
  host.replaceChildren();
  if (!state.person) return;
  const cue = $('crewCue').content.cloneNode(true);
  if (performer !== 'seedSinger') {
    const buddy = artist(performer);
    buddy.classList.add('buddy');
    cue.querySelector('.buddy').replaceWith(buddy);
  }
  cue.querySelector('.crewName').textContent = state.person.name;
  cue.querySelector('.crewLine').textContent = {
    idle: error ? '再来一次吧！' : '轮到你啦！按下麦克风',
    starting: '麦克风准备中…',
    recording: '开麦啦！再按一下结束',
    processing: '正在整理你的声音…',
    review: error ? '录音还在，点对勾重试' : '录音拿下！点对勾签到',
    sending: '正在为你打分…',
  }[next];
  // A new node restarts the spring even when switching directly between people.
  if (!['idle', 'recording', 'review'].includes(next)) cue.firstElementChild.classList.add('quiet');
  host.append(cue);
}
function phase(next, error = '') {
  state.phase = next;
  drawBand();
  $('recordButton').style.removeProperty('--volume');
  const ready = !!state.person;
  const view = {
    idle: ready
      ? ['准备就绪', 'mic', '开始录音', '至少发声 2 秒，试着变换音高或音色']
      : ['待录音', 'mic', '开始录音', '请先选择姓名，再点击麦克风录音'],
    starting: ['连接中', 'loader-circle', '正在连接', '正在打开麦克风…'],
    recording: ['录音中', 'square', '结束录音', '音量条会跟着声音跳动，满 15 秒自动结束'],
    processing: ['处理中', 'loader-circle', '正在处理', '正在处理录音…'],
    review: ['已录制', 'check', '确认签到', '可以先试听，不满意就重录'],
    sending: ['提交中', 'loader-circle', '正在签到', '正在分析声音丰富度…'],
  }[next];
  if (state.preview && next === 'idle') {
    view[0] = '仅预览';
    view[3] = '正式名单就绪后开放录音签到';
  }
  $('studio').className =
    'studio ' +
    next +
    (ready && next === 'idle' ? ' ready' : '') +
    (view[1] === 'loader-circle' ? ' busy' : '');
  $('mode').textContent = view[0];
  $('recordIcon').innerHTML = icon(view[1]);
  $('recordButton').setAttribute('aria-label', view[2]);
  $('recordButton').title = view[2];
  $('recordHint').className = error ? 'failure' : '';
  $('recordHint').textContent = error || view[3];
  showCrewCue(next, error);
  $('actions').hidden = next !== 'review';
  if (next === 'idle') {
    state.take = null;
    state.capture = null;
    time(0);
  }
  controls();
}
// Input level is measured independently of the elapsed time and score.
async function meter(capture) {
  if (state.phase !== 'recording' || state.capture !== capture) return;
  let level = 0;
  if (capture.captureId) {
    try {
      const response = await request('/api/capture/' + capture.captureId + '/level', {
        signal: AbortSignal.timeout(1200),
      });
      if (state.capture !== capture || state.phase !== 'recording') return;
      if (response.ended) return stop();
      level = response.level;
    } catch {
      if (state.capture !== capture || state.phase !== 'recording') return;
    }
  } else {
    capture.analyser.getFloatTimeDomainData(capture.signal);
    let energy = 0;
    for (const v of capture.signal) energy += v * v;
    level = Math.min(1, 10 * Math.sqrt(energy / capture.signal.length));
  }
  $('recordButton').style.setProperty('--volume', level);
  capture.history.unshift(level);
  capture.history.length = 14;
  if (!reducedMotion.matches && !document.documentElement.classList.contains('paused')) drawBand(level);
  for (const wave of document.querySelectorAll('.wave')) {
    Array.from(wave.children).forEach((bar, i) => {
      bar.style.setProperty('--amplitude', 0.06 + 1.15 * (capture.history[13 - i] || 0));
    });
  }
  setTimeout(() => meter(capture), 110);
}
function time(ms) {
  const seconds = Math.max(0, Math.min(15, Math.floor(ms / 1000)));
  const recording = state.phase === 'recording';
  const text = '00:' + String(recording ? 15 - seconds : seconds).padStart(2, '0');
  const value = text + (recording ? '<span> 秒后停止</span>' : '<span> / 00:15</span>');
  if ($('timer').innerHTML !== value) $('timer').innerHTML = value;
  $('progress').setAttribute('stroke-dashoffset', 1 - Math.min(ms / 15000, 1));
}
function context() {
  return (state.audioContext ||= new AudioContext());
}
async function start() {
  if (!state.person || completed(state.person.id)) return;
  const device = state.devices.find((d) => d.id === $('micSelect').value);
  if (!device) return notify('请先刷新麦克风列表');
  phase('starting');
  let stream;
  try {
    if (device.backend === 'local') {
      state.capture = await post('/api/capture/start', { deviceId: device.id, station: state.station });
    } else {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('请在本机或 HTTPS 页面使用浏览器麦克风');
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { noiseSuppression: true, echoCancellation: true },
      });
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.start();
      const analyser = context().createAnalyser();
      context().createMediaStreamSource(stream).connect(analyser);
      state.capture = { recorder, chunks, stream, analyser, signal: new Float32Array(analyser.fftSize) };
    }
    phase('recording');
    time(0);
    state.capture.history = [];
    meter(state.capture);
    const startTime = performance.now();
    state.timer = setInterval(() => {
      const elapsed = performance.now() - startTime;
      time(elapsed);
      if (elapsed >= 15000) stop();
    }, 60);
  } catch (error) {
    stream?.getTracks().forEach((t) => t.stop());
    phase(
      'idle',
      error.name === 'NotAllowedError'
        ? '麦克风权限被拒绝，请允许后重试'
        : error.message + '。请检查设备后重试',
    );
  }
}
async function stop() {
  if (state.phase !== 'recording') return;
  clearInterval(state.timer);
  phase('processing');
  const capture = state.capture;
  try {
    if (capture.captureId) {
      const result = await post('/api/capture/stop', { captureId: capture.captureId });
      const bytes = Uint8Array.from(atob(result.audioBase64), (ch) => ch.charCodeAt(0));
      state.take = new Blob([bytes], { type: 'audio/wav' });
      time(result.durationMs);
    } else {
      const { recorder, chunks } = capture;
      if (recorder.state !== 'inactive') {
        await new Promise((resolve, reject) => {
          recorder.onstop = resolve;
          recorder.onerror = reject;
          recorder.stop();
        });
      }
      capture.stream.getTracks().forEach((t) => t.stop());
      const decoded = await context().decodeAudioData(await new Blob(chunks).arrayBuffer());
      state.take = audioBufferToWav(decoded);
      time(decoded.duration * 1000);
    }
    phase('review');
    $('recordButton').focus({ preventScroll: true });
  } catch (error) {
    phase('idle', error.status ? error.message : '未能读取录音，请检查麦克风或切换设备后重试');
  } finally {
    capture.stream?.getTracks().forEach((t) => t.stop());
    state.capture = null;
  }
}
function audioBufferToWav(buffer) {
  const channels = buffer.numberOfChannels;
  const length = buffer.length * channels * 2 + 44;
  const bytes = new ArrayBuffer(length);
  const view = new DataView(bytes);
  const write = (offset, string) =>
    [...string].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, length - 8, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, length - 44, true);
  let offset = 44;
  for (let i = 0; i < buffer.length; i++)
    for (let ch = 0; ch < channels; ch++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i]));
      view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true);
      offset += 2;
    }
  return new Blob([view], { type: 'audio/wav' });
}
async function addDuckSound(blob) {
  const context = state.audioContext || new (window.AudioContext || window.webkitAudioContext)();
  state.audioContext = context;
  const original = await context.decodeAudioData(await blob.arrayBuffer());
  const tail = Math.floor(original.sampleRate * 0.42);
  const offline = new OfflineAudioContext(
    original.numberOfChannels,
    original.length + tail,
    original.sampleRate,
  );
  const source = offline.createBufferSource();
  source.buffer = original;
  source.connect(offline.destination);
  source.start(0);
  const oscillator = offline.createOscillator();
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(520, original.duration);
  oscillator.frequency.exponentialRampToValueAtTime(170, original.duration + 0.23);
  const gain = offline.createGain();
  gain.gain.setValueAtTime(0.0001, original.duration);
  gain.gain.exponentialRampToValueAtTime(0.28, original.duration + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, original.duration + 0.38);
  oscillator.connect(gain).connect(offline.destination);
  oscillator.start(original.duration);
  oscillator.stop(original.duration + 0.4);
  return audioBufferToWav(await offline.startRendering());
}
async function submit() {
  if (!state.take || !state.person) return;
  stopAudio();
  phase('sending');
  try {
    const form = new FormData();
    form.append('audio', state.take, 'voice.wav');
    form.append('employeeId', state.person.id);
    form.append('station', state.station);
    form.append('transform', ['stretch', 'reverse', 'echo'][Math.floor(Math.random() * 3)]);
    const row = await request('/api/checkins', { method: 'POST', body: form });
    navigate([], false);
    showResult(
      'success',
      row.employeeName,
      row.score,
      row.melodyBonus
        ? '解锁隐藏款 · Seeed Spark！' + (row.special ? ' 同时获得第 ' + row.special + ' 位彩蛋' : '')
        : row.special
        ? '第 ' + row.special + ' 位签到，解锁声音彩蛋！'
        : '你是第 ' + row.order + ' 位签到的伙伴',
    );
    sync();
  } catch (error) {
    if (error.status === 422) {
      const name = state.person.name;
      phase('idle', error.message);
      $('recordButton').setAttribute('aria-label', '重新录音');
      $('mode').textContent = '请重录';
      showResult(
        'low',
        name,
        error.score,
        error.code === 'LOW_SCORE'
          ? '需要达到 ' + error.minimumScore + ' 分。试着变换音高、音色和节奏。'
          : error.message,
      );
    } else if (error.status === 409) {
      const name = state.person.name;
      navigate([], false);
      showResult('duplicate', name, null, '这个名字已完成签到，请选择下一位。');
      sync();
    } else {
      phase('review', '录音已保留，点击对勾重新提交');
      showResult('network', state.person.name, null, '暂未收到评分，录音已保留。请检查网络后重试。');
    }
  }
}

function showResult(kind, name, score, hint) {
  const dialog = $('result');
  const [title, label] = {
    success: ['签到成功', '下一位签到'],
    low: ['签到失败', '重新录音'],
    duplicate: ['已签到', '下一位签到'],
    network: ['提交失败', '重新提交'],
  }[kind];
  dialog.dataset.kind = kind;
  $('resultArtist').replaceChildren(artist(performer));
  $('resultTitle').textContent = title;
  $('resultPerson').textContent = name;
  $('resultScore').hidden = !Number.isFinite(score);
  $('points').textContent = Number.isFinite(score) ? score.toFixed(1) : '';
  $('resultHint').textContent = hint;
  $('resultAction').textContent = label;
  dialog.showModal();
}

let player = null;
function stopAudio() {
  if (!player) return;
  const old = player;
  player = null;
  old.source?.stop();
  old.button.innerHTML = old.label;
  old.button.setAttribute('aria-label', old.name);
}
async function play(button, take, transform, special = null) {
  const active = player?.button === button;
  stopAudio();
  if (active) return;
  const current = (player = {
    button,
    label: button.innerHTML,
    name: button.getAttribute('aria-label') || button.textContent,
  });
  button.innerHTML = icon('square') + '<span>停止</span>';
  button.setAttribute('aria-label', '停止播放');
  try {
    const ctx = context();
    await ctx.resume();
    const recording = typeof take === 'string'
      ? await fetch('/audio/' + encodeURIComponent(take)).then(response => {
          if (!response.ok) throw new Error('音频读取失败');
          return response.blob();
        })
      : take;
    const playback = special ? await addDuckSound(recording) : recording;
    const decoded = await ctx.decodeAudioData(await playback.arrayBuffer());
    if (current !== player) return;
    if (transform === 'reverse') {
      for (let i = 0; i < decoded.numberOfChannels; i++) decoded.getChannelData(i).reverse();
    }
    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.playbackRate.value = transform === 'stretch' ? 0.78 : transform === 'reverse' ? 1.08 : 1;
    source.connect(ctx.destination);
    if (transform === 'echo') {
      const delay = ctx.createDelay();
      const gain = ctx.createGain();
      delay.delayTime.value = 0.13;
      gain.gain.value = 0.35;
      source.connect(delay).connect(gain).connect(ctx.destination);
    }
    source.onended = () => {
      if (player === current) stopAudio();
    };
    source.start();
    current.source = source;
  } catch {
    if (player === current) {
      stopAudio();
      if ($('board').open) $('boardNote').textContent = '音频播放失败，请稍后重试';
      else notify('试听失败，请重试');
    }
  }
}
function renderBoard() {
  const rows = [...state.checkins].sort((a, b) => b.score - a.score);
  $('boardNote').textContent = rows.length
    ? '共 ' + rows.length + ' 人签到 · 圆环表示得分占比 · 点击播放哈哈镜版'
    : '等待第一段声音';
  $('leaderboard').innerHTML = rows
    .map((row, i) => {
      const share = row.scorePool ? (row.score / row.scorePool) * 100 : 0;
      const name = escapeHtml(row.employeeName);
      return (
        '<div class="score"><b>' +
        (i + 1) +
        '</b><div><strong>' +
        name +
        '</strong><small>' +
        escapeHtml(row.employee?.department || '') +
        (row.melodyBonus ? ' · 隐藏款' : '') +
        (row.special ? ' · 彩蛋 ' + row.special : '') +
        '</small></div>' +
        '<span class="ring" style="--share:' +
        share +
        '%"><span>' +
        share.toFixed(1) +
        '%</span></span><b>' +
        Number(row.score).toFixed(1) +
        ' 分</b>' +
        '<button aria-label="播放哈哈镜版" data-id="' +
        row.id +
        '">' +
        icon('play') +
        '<span>播放</span></button></div>'
      );
    })
    .join('');
}
$('leaderboard').onclick = (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  const row = state.checkins.find((r) => r.id === button.dataset.id);
  if (row) play(button, row.filename, row.transform, row.activeDurationMs ? row.special : null);
};
$('openBoard').onclick = () => {
  renderBoard();
  $('board').showModal();
};
$('closeBoard').onclick = () => $('board').close();
$('board').onclose = stopAudio;
$('resultAction').onclick = () => {
  const kind = $('result').dataset.kind;
  $('result').close();
  if (kind === 'low') start();
  if (kind === 'network') submit();
};
$('result').onclose = () => {
  if ($('result').open) return;
  if (state.person) {
    if (!$('recordButton').disabled) $('recordButton').focus({ preventScroll: true });
  } else {
    $('prompt').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
};
$('recordButton').onclick = () => ({ idle: start, recording: stop, review: submit })[state.phase]?.();
$('listen').onclick = () => play($('listen'), state.take);
$('rerecordButton').onclick = () => {
  stopAudio();
  phase('idle');
  $('recordButton').focus();
};
$('micSelect').onchange = (e) => {
  localStorage.setItem('seeed-mic-id', e.target.value);
  e.target.title = e.target.selectedOptions[0].textContent;
  notify('已切换麦克风');
};
$('refreshMics').onclick = () => scan(true);
$('grid').onclick = directoryClick;
$('nameSearch').oninput = () => {
  if (state.person) {
    state.person = null;
    phase('idle');
  }
  renderGrid();
};
$('steps').onclick = (e) => {
  const step = e.target.closest('button:enabled');
  if (step) navigate(state.path.slice(0, Number(step.dataset.step)));
};
$('back').onclick = () => navigate(state.path.slice(0, -1));
document.onkeydown = (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === 'k' &&
    state.phase === 'idle' &&
    !document.querySelector('dialog[open]')
  ) {
    e.preventDefault();
    $('nameSearch').focus();
  }
};
for (const wave of document.querySelectorAll('.wave')) {
  wave.innerHTML = [6, 11, 21, 13, 31, 46, 24, 16, 39, 64, 82, 47, 25, 13]
    .map((h) => '<i style="--h:' + h + 'px"></i>')
    .join('');
}
// The banner and idle bars share a 120 BPM visual beat. Only the meter drives bars while recording.
const equalizer = document.querySelector('.equalizer');
for (const height of [
  5, 12, 23, 36, 21, 46, 68, 95, 56, 31, 18, 27, 48, 66, 44, 29, 16, 37, 55, 33, 12, 6,
]) {
  const bar = document.createElement('i');
  bar.style.setProperty('--height', height + '%');
  equalizer.append(bar);
}
for (const group of document.querySelectorAll('.equalizer,.wave')) {
  Array.from(group.children).forEach((bar, index) => {
    bar.style.setProperty('--offset', -(index * 72) + 'ms');
  });
}
const motionToggle = $('motionToggle');
const cover = document.querySelector('.art');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function setPaused(paused) {
  document.documentElement.classList.toggle('paused', paused);
  drawBand();
  cover.src = paused || reducedMotion.matches ? '/mascot-still.svg' : '/mascot.svg';
  const label = paused ? '播放首页动画' : '暂停首页动画';
  motionToggle.title = label;
  motionToggle.setAttribute('aria-label', label);
  motionToggle.innerHTML = paused
    ? icon('play')
    : '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 5v14m8-14v14" stroke-width="4"/></svg>';
}
motionToggle.onclick = () => {
  const paused = !document.documentElement.classList.contains('paused');
  setPaused(paused);
  localStorage.setItem('seeed-motion-paused', String(paused));
};
function syncMotion() {
  setPaused(localStorage.getItem('seeed-motion-paused') === 'true');
}
reducedMotion.addEventListener('change', syncMotion);
syncMotion();
phase('idle');
sync();
scan();
if ('EventSource' in window) {
  const events = new EventSource('/api/checkins/events');
  events.onmessage = (event) => {
    if (Number(event.data) !== state.checkins.length) sync();
  };
}
setInterval(sync, 7000);
