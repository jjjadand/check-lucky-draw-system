import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Encrypter, Decrypter } from 'age-encryption';
import roster from '../roster.js';
import cloudStore from '../cloud.js';

const [mode, source = 'local'] = process.argv.slice(2);
if (!['backup', 'restore'].includes(mode) || !['local', 'cloud'].includes(source)) {
  throw new Error('Expected backup|restore local|cloud');
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-backup-'));
const tree = path.join(dir, 'snapshot');
const snapshot = path.join(tree, source);
const keyPath = process.env.BACKUP_IDENTITY || path.join(os.homedir(), '.config/seeed-checkin/backup.agekey');
const digest = data => createHash('sha256').update(data).digest('hex');
const audioName = name => {
  if (!/^[\da-f-]{36}\.(wav|webm)$/.test(name)) throw new Error('Unexpected audio name');
  return 'uploads/' + name;
};

async function backup() {
  const remote = source === 'cloud' ? cloudStore() : null;
  const read = async file => {
    if (remote) {
      const blob = await remote.read(file);
      if (!blob && file === 'employees.md') return fs.readFileSync('employees.md');
      if (!blob && file === 'data/checkins.json') return null;
      if (!blob) throw new Error(`Missing ${file}`);
      return blob.data;
    }
    if (file === 'data/checkins.json' && !fs.existsSync(file)) return null;
    return fs.readFileSync(file === 'employees.md' ? roster.rosterPath() : file);
  };
  const people = await read('employees.md');
  const index = await read('data/checkins.json');
  const records = index ?? Buffer.from('[]');
  const rows = JSON.parse(records);
  if (!Array.isArray(rows)) throw new Error('Invalid check-in index');
  const recipient = fs.readFileSync(new URL('./recipient.txt', import.meta.url), 'utf8').trim();
  const version = digest(Buffer.concat([Buffer.from(recipient), people, records]));
  const summaryPath = path.join(snapshot, 'summary.json');
  const prev = fs.existsSync(summaryPath) ? JSON.parse(fs.readFileSync(summaryPath)) : {};
  if (!index && prev.checkedIn) throw new Error('Index missing, keeping the last complete backup');
  const rosterFile = path.join(snapshot, 'employees.md');
  const encryptedRoster = rosterFile + '.age';
  if (version === prev.version && fs.existsSync(rosterFile) && !fs.existsSync(encryptedRoster)) {
    return console.log('Backup already current');
  }
  const save = async (file, data) => {
    const destination = path.join(snapshot, file + '.age');
    const writer = new Encrypter();
    writer.addRecipient(recipient);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, await writer.encrypt(data));
  };
  fs.mkdirSync(snapshot, { recursive: true });
  fs.writeFileSync(rosterFile, people);
  fs.rmSync(encryptedRoster, { force: true });
  await save('data/checkins.json', records);
  for (const row of rows) {
    const file = audioName(row.filename);
    if (prev.recipient === digest(recipient) && fs.existsSync(path.join(snapshot, file + '.age'))) continue;
    await save(file, await read(file));
  }
  const total = roster.readEmployees(people.toString()).length;
  const percent = total ? Math.round(rows.length * 1000 / total) / 10 : 0;
  const summary = { checkedIn: rows.length, total, percent, updated: new Date().toISOString(), version, recipient: digest(recipient) };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n');
  fs.writeFileSync(path.join(snapshot, 'README.md'), `# ${source === 'cloud' ? '云端' : '本机'}签到进度\n\n**${rows.length} / ${total} 人** · ${percent}%\n\n最近备份于 ${summary.updated}。\n\n打开 [人员名单](employees.md) 可查看姓名和分组。在 main 分支执行 \`npm run restore -- ${source}\` 恢复整个快照。解密签到记录和录音需要本机私钥。\n`);
  git('-C', tree, 'add', '--', source);
  git('-C', tree, 'commit', '-m', `Back up ${source} check-ins (${rows.length}) [skip ci]`);
  git('-C', tree, 'push', 'origin', 'HEAD:refs/heads/data-backup');
  console.log(`Backed up ${rows.length} recordings`);
}
async function restore() {
  const reader = new Decrypter();
  reader.addIdentity(fs.readFileSync(keyPath, 'utf8').trim());
  const output = fs.mkdtempSync(path.resolve('restored-' + source + '-'));
  async function unpack(file) {
    const data = Buffer.from(await reader.decrypt(fs.readFileSync(path.join(snapshot, file + '.age'))));
    const dest = path.join(output, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data, { mode: 0o600 });
    return data;
  }
  const rows = JSON.parse(await unpack('data/checkins.json'));
  const rosterFile = path.join(snapshot, 'employees.md');
  if (fs.existsSync(rosterFile)) {
    fs.copyFileSync(rosterFile, path.join(output, 'employees.md'));
  } else {
    await unpack('employees.md');
  }
  for (const row of rows) await unpack(audioName(row.filename));
  console.log(output);
}
try {
  git('fetch', '--no-tags', 'origin', 'refs/heads/data-backup');
  git('worktree', 'add', '--detach', tree, 'FETCH_HEAD');
  if (mode === 'backup') await backup();
  else await restore();
} finally {
  if (fs.existsSync(path.join(tree, '.git'))) git('worktree', 'remove', '--force', tree);
  fs.rmSync(dir, { recursive: true, force: true });
}
