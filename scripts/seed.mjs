import { put, get } from '@vercel/blob';
import fs from 'node:fs';
import path from 'node:path';
import roster from '../roster.js';

// Only initialize an empty store. Upload the index last so every listed track is playable.
const dir = process.argv[2];
const read = file => fs.readFileSync(path.join(dir || '.', file));
const people = dir ? read('employees.md') : fs.readFileSync(roster.rosterPath());
const index = 'data/checkins.json';
const data = read(index);
const rows = JSON.parse(data);
const opts = { access: 'private', useCache: false };
if (await get(index, opts)) throw new Error('Cloud check-ins already exist. Import cancelled.');
async function upload(file, bytes, type) {
  const existing = await get(file, opts);
  if (existing) {
    const previous = Buffer.from(await new Response(existing.stream).arrayBuffer());
    if (!previous.equals(bytes)) throw new Error(`Cloud file differs: ${file}`);
    return;
  }
  await put(file, bytes, { access: 'private', contentType: type, allowOverwrite: false });
}
await upload('employees.md', people, 'text/markdown');
for (const row of rows) {
  if (!/^[\da-f-]{36}\.wav$/.test(row.filename)) throw new Error('Expected WAV filename');
  const file = 'uploads/' + row.filename;
  await upload(file, read(file), 'audio/wav');
}
await put(index, data, {access: 'private', contentType: 'application/json', allowOverwrite: false});
console.log(`Imported ${rows.length} check-ins`);
