// Print latency percentiles from a running server.
// Usage: node scripts/stats.mjs [baseUrl]
const base = process.argv[2] || 'http://localhost:3000';
const stats = await (await fetch(`${base}/api/stats`)).json();
const rows = Object.entries(stats);
if (!rows.length) console.log('no samples yet');
for (const [kind, s] of rows) {
  console.log(`${kind.padEnd(24)} n=${String(s.n).padStart(4)}  p50=${String(s.p50).padStart(6)} ms  p90=${String(s.p90).padStart(6)} ms  max=${s.max} ms`);
}
