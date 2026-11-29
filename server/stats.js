// Latency metrics: server stage timings per turn, plus the phone's mic-release -> first-voice time.
// Kept in its own table on the shared SQLite connection.
import { db } from './db.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS metrics_kind ON metrics(kind, id);
`);

const qIns = db.prepare('INSERT INTO metrics (session_id, kind, ms, created_at) VALUES (?, ?, ?, ?)');
const qByKind = db.prepare('SELECT ms FROM metrics WHERE kind = ? ORDER BY id DESC LIMIT ?');
const qKinds = db.prepare('SELECT DISTINCT kind FROM metrics ORDER BY kind');

export function addMetric(sessionId, kind, ms) {
  qIns.run(sessionId, kind, Math.round(ms), Date.now());
}

// Nearest-rank percentile over a sorted array.
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

// p50/p90/max over the most recent `limit` samples of each kind.
export function metricStats(limit = 500) {
  const out = {};
  for (const { kind } of qKinds.all()) {
    const v = qByKind.all(kind, limit).map((r) => r.ms).sort((a, b) => a - b);
    out[kind] = { n: v.length, p50: percentile(v, 0.5), p90: percentile(v, 0.9), max: v.at(-1) };
  }
  return out;
}
