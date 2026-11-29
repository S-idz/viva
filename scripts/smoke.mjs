// End-to-end smoke test against a running server, typed answers only.
// Usage: node scripts/smoke.mjs [baseUrl]
const base = process.argv[2] || 'http://localhost:3000';
const json = async (path, body) => {
  const res = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(data)}`);
  return data;
};

const health = await json('/api/health');
console.log('health', JSON.stringify(health.keys));
const s = await json('/api/session', { chapter: 'photosynthesis' });
console.log('opening:', s.say.slice(0, 80), '| audio:', Boolean(s.audio));

const answers = [
  'plants sunlight aur carbon dioxide aur water se glucose banate hain',
  'pata nahi',
  'chlorophyll light energy absorb karta hai aur chemical energy banti hai',
  'kyunki white part mein chlorophyll nahi hota to light absorb nahi hoti',
  'pata nahi',
  'pata nahi',
  'roots se xylem ke through paani upar jaata hai, transpiration pull karta hai',
  'neela colour petals mein dikhega kyunki xylem paani upar le jaata hai',
  'glucose starch ban ke store hota hai, iodine se blue black hota hai',
  'dhake hue part mein starch nahi milega to iodine blue black nahi hoga',
];
let last;
for (const text of answers) {
  last = await json('/api/turn', { session: s.id, text });
  if (!last.judged) {
    console.log('judge unavailable, examiner asked again:', last.say);
    continue;
  }
  console.log(`${last.judged.assessment.padEnd(9)} -> ${last.done ? 'DONE' : `${last.node.id}/${last.node.phase}`} | ${last.say.slice(0, 70)} | ${JSON.stringify(last.ms)}`);
  if (last.done) break;
  await new Promise((r) => setTimeout(r, Number(process.env.SMOKE_GAP_MS || 0))); // real students pause ~20-30 s
}
const r = (await json(`/api/session/${s.id}`)).report;
console.log('report: concept', r.concept, 'words', r.words, 'stuck', r.stuck?.id);
console.log(r.chain.map((c) => `${'  '.repeat(c.depth ?? 0)}${c.id}: ${c.status}`).join('\n'));
