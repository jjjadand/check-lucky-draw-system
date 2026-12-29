// A single versioned index keeps check-in order and the duplicate check atomic.
const { setTimeout: delay } = require('node:timers/promises');
const options = { access: 'private' };
const index = 'data/checkins.json';

module.exports = function cloudStore(blob = require('@vercel/blob')) {
  async function read(name) {
    const result = await blob.get(name, { ...options, useCache: false });
    if (!result) return null;
    return { data: Buffer.from(await new Response(result.stream).arrayBuffer()), etag: result.blob.etag };
  }
  async function snapshot() {
    const file = await read(index);
    if (!file) return { rows: [] };
    if (!file.etag) throw new Error('Missing check-in version');
    const rows = JSON.parse(file.data.toString());
    if (!Array.isArray(rows)) throw new Error('Invalid check-in index');
    return { rows, etag: file.etag };
  }
  async function append(record, audio) {
    const key = 'uploads/' + record.filename;
    let uploaded = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const { rows, etag } = await snapshot();
      if (rows.some(row => row.id === record.id)) return rows;
      if (rows.some(row => row.employeeId === record.employeeId)) {
        if (uploaded) await blob.del(key);
        return null;
      }
      if (!uploaded) {
        await blob.put(key, audio, { ...options, contentType: record.mimeType });
        uploaded = true;
      }
      const order = rows.length + 1;
      rows.push({ ...record, order, special: [66, 88, 100].includes(order) ? order : null });
      try {
        await blob.put(index, JSON.stringify(rows), {
          ...options, contentType: 'application/json',
          ...(etag ? { ifMatch: etag } : { allowOverwrite: false })
        });
        return rows;
      } catch (error) {
        // Two terminals may both try to create the very first index.
        if (!(error instanceof blob.BlobPreconditionFailedError) && (etag || !(await read(index)))) throw error;
        await delay(30 + Math.random() * 80);
      }
    }
    throw new Error('Concurrent check-ins, please retry');
  }
  return { read, snapshot, append };
};
