// SQLite via Node's built-in module (Node >= 22.13). No native deps.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DB_PATH = process.env.DB_PATH || './data/viva.db';
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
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

export function getTurns(sessionId) {
  return qTurns.all(sessionId).map((t) => ({ ...t, meta: t.meta ? JSON.parse(t.meta) : null }));
}
