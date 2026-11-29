// Send one recorded audio file as a viva turn, to test speech-to-text end to end.
// Usage: node scripts/clip.mjs <audio file> [baseUrl]
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';

const [file, base = 'http://localhost:3000'] = process.argv.slice(2);
if (!file) throw new Error('usage: node scripts/clip.mjs <audio file> [baseUrl]');
const types = { '.wav': 'audio/wav', '.webm': 'audio/webm', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };

const s = await (await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
const fd = new FormData();
fd.append('session', s.id);
fd.append('file', new Blob([readFileSync(file)], { type: types[extname(file).toLowerCase()] || 'application/octet-stream' }), basename(file));
const t0 = performance.now();
const res = await fetch(`${base}/api/turn`, { method: 'POST', body: fd });
const data = await res.json();
console.log(res.status, JSON.stringify({ transcript: data.transcript, judged: data.judged, ms: data.ms, error: data.error }));
console.log('client round trip', Math.round(performance.now() - t0), 'ms');
