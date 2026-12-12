// Load test: N classes of 40 students, each starting a viva and sending typed answers as fast as the
// server replies (a closed loop, no think time). Keyless servers only: every turn is judged by the
// keyword judge, so this measures the Node app and SQLite, not Groq or any other provider.
//
// Usage: node scripts/load/classes.mjs [--url http://127.0.0.1:3000] [--classes 1] [--students 40]
//                                      [--turns 18] [--duration 20] [--chapter photosynthesis]
// Real students pause ~20-30 s between answers, so one class sends ~1.6 turns/s; divide the measured
// turns/s by that to get how many real classes the server keeps up with.
import autocannon from 'autocannon';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

// Answers rotate so the keyword judge sees right, partial and "don't know" answers.
export const ANSWERS = [
  'plants sunlight aur carbon dioxide aur water se glucose banate hain aur oxygen release karte hain',
  'pata nahi',
  'chlorophyll light energy absorb karta hai aur chemical energy banti hai',
  'roots se xylem ke through paani upar jaata hai',
  'I am not sure, maybe the leaf makes food',
];

const DEFAULTS = { url: 'http://127.0.0.1:3000', classes: 1, students: 40, turns: 18, duration: 20, chapter: 'photosynthesis' };
const NUMERIC = ['classes', 'students', 'turns', 'duration'];

export function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    const value = argv[i + 1];
    if (!(key in DEFAULTS) || value === undefined) throw new Error(`unknown or incomplete option: ${argv[i]}`);
    opts[key] = NUMERIC.includes(key) ? Number(value) : value;
  }
  for (const k of NUMERIC) {
    if (!(Number.isFinite(opts[k]) && opts[k] > 0)) throw new Error(`--${k} must be a positive number`);
  }
  if (!Number.isInteger(opts.classes) || !Number.isInteger(opts.students) || !Number.isInteger(opts.turns)) {
    throw new Error('--classes, --students and --turns must be whole numbers');
  }
  opts.url = opts.url.replace(/\/$/, '');
  return opts;
}

// Nearest-rank percentile, the same method as server/stats.js.
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

export function summarise(latencies) {
  return { n: latencies.length, p50: percentile(latencies, 0.5), p90: percentile(latencies, 0.9), p99: percentile(latencies, 0.99), max: latencies.length ? Math.max(...latencies) : null };
}

export function machine() {
  const cpus = os.cpus();
  return { cpu: cpus[0]?.model.trim() ?? 'unknown', cores: cpus.length, ramGiB: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}`, node: process.version };
}

// The request sequence each simulated student loops over: start a viva, then up to `turns` answers.
// A turn with no session (the session call failed, e.g. a 429) or after the viva ended returns null,
// which makes autocannon start the sequence again with a fresh context: a new viva.
export function studentRequests({ chapter, turns }, record) {
  const json = { 'content-type': 'application/json' };
  const session = {
    method: 'POST',
    path: '/api/session',
    headers: json,
    body: JSON.stringify({ chapter }),
    onResponse(status, body, context) {
      record('session', status);
      if (status === 200) context.session = JSON.parse(body).id;
    },
  };
  const turn = (i) => ({
    method: 'POST',
    path: '/api/turn',
    headers: json,
    setupRequest(req, context) {
      if (!context.session || context.done) return null;
      return { ...req, body: JSON.stringify({ session: context.session, text: ANSWERS[i % ANSWERS.length] }) };
    },
    onResponse(status, body, context) {
      record('turn', status);
      if (status === 200 && JSON.parse(body).done) context.done = true;
    },
  });
  return [session, ...Array.from({ length: turns }, (_, i) => turn(i))];
}

export async function runLoad(opts) {
  const health = await fetch(`${opts.url}/api/health`).then((r) => r.json());
  if (health.keys?.judge || health.keys?.stt) {
    throw new Error(`the server at ${opts.url} has provider keys set (${JSON.stringify(health.keys)}); load-test a keyless server so no quota is spent`);
  }

  const connections = opts.classes * opts.students;
  const byKind = { session: [], turn: [] };
  const status = { session: {}, turn: {} };
  // onResponse (inside autocannon's client) runs synchronously just before the tracker's 'response'
  // event for the same reply, so the kind recorded here belongs to the latency reported there.
  let lastKind = null;
  const record = (kind, code) => {
    lastKind = kind;
    status[kind][code] = (status[kind][code] || 0) + 1;
  };

  const result = await new Promise((resolve, reject) => {
    const instance = autocannon(
      { url: opts.url, connections, duration: opts.duration, timeout: 30, requests: studentRequests(opts, record) },
      (err, res) => (err ? reject(err) : resolve(res)),
    );
    instance.on('response', (_client, code, _bytes, ms) => {
      if (lastKind && code === 200) byKind[lastKind].push(ms);
      lastKind = null;
    });
  });

  const turns = summarise(byKind.turn);
  return {
    opts,
    connections,
    machine: machine(),
    seconds: result.duration,
    session: { ...summarise(byKind.session), status: status.session },
    turn: { ...turns, status: status.turn, perSecond: Math.round((turns.n / result.duration) * 10) / 10 },
    errors: result.errors,
    timeouts: result.timeouts,
  };
}

export function format(r) {
  const row = (name, s) =>
    `${name.padEnd(8)} ok=${String(s.n).padStart(6)}  p50=${s.p50 ?? '-'} ms  p90=${s.p90 ?? '-'} ms  p99=${s.p99 ?? '-'} ms  max=${s.max ?? '-'} ms  status=${JSON.stringify(s.status)}`;
  const m = r.machine;
  const lines = [
    `machine: ${m.cpu} x${m.cores}, ${m.ramGiB} GiB RAM, ${m.os}, Node ${m.node}`,
    `load:    ${r.opts.classes} class(es) x ${r.opts.students} students = ${r.connections} connections, ${r.opts.turns} turns per viva, ${r.seconds} s, closed loop`,
    row('session', r.session),
    row('turn', r.turn),
    `turns/s: ${r.turn.perSecond} (one real class sends ~1.6 turns/s)`,
    `errors:  ${r.errors} connection errors, ${r.timeouts} timeouts`,
  ];
  if (r.session.status[429] || r.turn.status[429]) {
    lines.push('note:    429s are the per-IP rate limits: every simulated student shares this machine\'s IP. Start the server with RATE_LIMIT_SESSIONS_PER_10MIN=0 RATE_LIMIT_TURNS_PER_MIN=0 to measure the server itself.');
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(format(await runLoad(parseArgs(process.argv.slice(2)))));
  } catch (err) {
    console.error(`load test failed: ${err.message}`);
    process.exitCode = 1;
  }
}
