// SQLite via Node's built-in module (Node >= 22.13). No native deps.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DB_PATH = process.env.DB_PATH || './data/viva.db';
if (DB_PATH !== ':memory:') mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
// busy_timeout: a second process (a backup, sqlite3 shell, a rolling restart) waits instead of failing
// the student's turn with SQLITE_BUSY. foreign_keys: the turns -> sessions reference is enforced.
db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    chapter TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    role TEXT NOT NULL CHECK (role IN ('examiner','student')),
    text TEXT NOT NULL,
    node_id TEXT,
    meta TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS turns_session ON turns(session_id, id);
`);

const qInsSession = db.prepare('INSERT INTO sessions (id, chapter, state, created_at) VALUES (?, ?, ?, ?)');
const qGetSession = db.prepare('SELECT * FROM sessions WHERE id = ?');
const qSetState = db.prepare('UPDATE sessions SET state = ?, ended_at = ? WHERE id = ?');
const qInsTurn = db.prepare('INSERT INTO turns (session_id, role, text, node_id, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)');
const qTurns = db.prepare('SELECT role, text, node_id, meta, created_at FROM turns WHERE session_id = ? ORDER BY id');

export function createSession(id, chapter, state) {
  qInsSession.run(id, chapter, JSON.stringify(state), Date.now());
}

export function getSession(id) {
  // Request bodies are untrusted: an object, number or missing id would make SQLite throw (a 500).
  if (typeof id !== 'string' || !id || id.length > 100) return null;
  const row = qGetSession.get(id);
  if (!row) return null;
  return { ...row, state: JSON.parse(row.state) };
}

export function saveState(id, state, ended = false) {
  qSetState.run(JSON.stringify(state), ended ? Date.now() : null, id);
}

export function addTurn(sessionId, role, text, nodeId = null, meta = null) {
  qInsTurn.run(sessionId, role, text, nodeId, meta ? JSON.stringify(meta) : null, Date.now());
}

// Delete sessions (and their turns and metrics) created before `before` (ms epoch). Nothing calls this
// on its own: the database otherwise grows by a few KB per viva forever. Returns sessions removed.
export function pruneSessions(before) {
  const hasMetrics = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'metrics'").get();
  db.exec('BEGIN');
  try {
    if (hasMetrics) db.prepare('DELETE FROM metrics WHERE session_id IN (SELECT id FROM sessions WHERE created_at < ?)').run(before);
    db.prepare('DELETE FROM turns WHERE session_id IN (SELECT id FROM sessions WHERE created_at < ?)').run(before);
    const { changes } = db.prepare('DELETE FROM sessions WHERE created_at < ?').run(before);
    db.exec('COMMIT');
    return Number(changes);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getTurns(sessionId) {
  return qTurns.all(sessionId).map((t) => ({ ...t, meta: t.meta ? JSON.parse(t.meta) : null }));
}
