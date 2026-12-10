// Starts the real server (server/index.js only listens, it exports no app) on a random port with a temp
// database, no .env, and no provider keys unless a test passes them. Optional `mock` routes are served
// by test/helpers/mock-fetch.mjs inside the server process, so no request ever leaves the machine.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const KEYS = ['GROQ_API_KEY', 'SARVAM_API_KEY', 'ANTHROPIC_API_KEY', 'TTS_SPEAKER', 'DB_PATH', 'PORT'];

// Tests read transcripts as the operator; one test checks they stay hidden without this header.
export const TEST_ADMIN_TOKEN = 'test-admin-token';

export function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of KEYS) delete env[k];
  for (const k of Object.keys(env)) if (k.startsWith('NODE_TEST')) delete env[k]; // the server is not a test file
  return { ...env, LOG_LEVEL: 'info', ADMIN_TOKEN: TEST_ADMIN_TOKEN, ...extra };
}

export async function startServer({ env = {}, mock = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'viva-test-'));
  const dbPath = join(dir, 'nested', 'dir', 'viva.db'); // also checks that db.js creates the directory
  const args = [];
  const extra = { DB_PATH: dbPath, PORT: '0', ...env };
  if (mock) {
    const file = join(dir, 'mock.json');
    writeFileSync(file, JSON.stringify({ routes: mock }));
    extra.MOCK_FETCH_FILE = file;
    extra.MOCK_FETCH_LOG = join(dir, 'fetch.log');
    args.push('--import', pathToFileURL(join(ROOT, 'test', 'helpers', 'mock-fetch.mjs')).href);
  }
  args.push(join(ROOT, 'server', 'index.js'));
  const child = spawn(process.execPath, args, { cwd: ROOT, env: cleanEnv(extra), stdio: ['ignore', 'pipe', 'pipe'] });

  let logs = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${logs}`)), 15_000);
    const onData = (d) => {
      logs += d;
      const m = logs.match(/listening at http:\/\/[^\s"]+:(\d+)/i);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}:\n${logs}`));
    });
  });
  child.stdout.on('data', (d) => (logs += d));
  child.stderr.on('data', (d) => (logs += d));

  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    dbPath,
    logs: () => logs,
    fetchLog: () =>
      extra.MOCK_FETCH_LOG && existsSync(extra.MOCK_FETCH_LOG)
        ? readFileSync(extra.MOCK_FETCH_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
        : [],
    async stop() {
      if (child.exitCode === null) {
        const gone = new Promise((r) => child.once('exit', r));
        child.kill();
        await gone;
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

// fetch wrapper: returns { status, body } with body parsed as JSON when possible.
export async function call(base, path, { method, json, form, headers } = {}) {
  const init = { method: method || (json !== undefined || form ? 'POST' : 'GET'), headers: { 'x-admin-token': TEST_ADMIN_TOKEN, ...headers } };
  if (json !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = typeof json === 'string' ? json : JSON.stringify(json);
  } else if (form) {
    init.body = form;
  }
  const res = await fetch(base + path, init);
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch {}
  return { status: res.status, body, text };
}

export const groqJudgement = (assessment, extra = {}) => ({
  status: 200,
  json: {
    choices: [{ message: { content: JSON.stringify({ heard_clearly: true, assessment, words_score: 4, evidence: `mock ${assessment}`, ack: 'Theek hai.', readback_say: '', ...extra }) } }],
    usage: { prompt_tokens: 1, completion_tokens: 1 },
  },
});
