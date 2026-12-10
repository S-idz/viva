// End-to-end check of misconception diagnosis through the Node app, against the real AI service,
// a real judge model and local Supabase: a student's answer shows a known wrong idea, the examiner
// probes it, the report names it with the student's words, and the teacher sees it on the class
// heatmap, labels it, and another teacher cannot see any of it.
// Usage: node scripts/e2e-diagnosis.mjs [http://localhost:3100]
const BASE = process.argv[2] || 'http://localhost:3100';
const USED_UP = 'elec.circuit.current_used_up';

function client() {
  const jar = new Map();
  return async (path, body, method = body ? 'POST' : 'GET') => {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const [k, v] = kv.split('=');
      if (v) jar.set(k, v);
      else jar.delete(k);
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  };
}

const must = async (p) => {
  const r = await p;
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const check = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok - ${msg}`);
};
const rnd = Math.random().toString(36).slice(2, 8);

const health = await must(client()('/api/health'));
check(health.chapters.find((c) => c.id === 'electricity')?.diagnosis, 'electricity has a misconception bank');

const teacher = client();
await must(teacher('/api/auth/signup', { email: `teacher-${rnd}@example.com`, password: 'correct-horse-1' }));
const cls = await must(teacher('/api/classes', { name: '10A' }));
check(/^[A-Z0-9]{6}$/.test(cls.code), `teacher created class ${cls.code}`);

const student = client();
await must(student('/api/auth/join', { code: cls.code, nickname: `asha-${rnd}`, pin: '2468' }));
const s = await must(student('/api/session', { chapter: 'electricity', lang: 'en' }));

// The wrong idea, in Hinglish, as a student would say it.
let turn = await must(student('/api/turn', { session: s.id, text: 'Battery se current bulb mein jaata hai, bulb thoda current use kar leta hai roshni ke liye, isliye wapas battery mein kam current jaata hai.' }));
console.log(`   examiner: ${turn.say}`);
check(/0\.5 A/.test(turn.say), 'examiner asked the authored probe for "current used up"');
turn = await must(student('/api/turn', { session: s.id, text: 'Bulb ke baad wala ammeter kam dikhayega, 0.5 se kam, kyunki bulb ne kuch current le liya.' }));
check(/back to the main questions/i.test(turn.say), 'probe answered; viva resumed');
for (let i = 0; i < 20 && !turn.done; i += 1) turn = await must(student('/api/turn', { session: s.id, text: 'pata nahi' }));
check(turn.done, 'viva finished');

const named = turn.report.misconceptions.find((m) => m.id === USED_UP);
check(named?.status === 'confirmed', `report confirms the wrong idea, quoting: "${named?.quote}"`);
check(turn.say.includes('energy, not current'), 'spoken debrief gives the authored fix');
await new Promise((r) => setTimeout(r, 2000)); // the save is fire-and-forget

const heat = await must(teacher(`/api/classes/${cls.id}/heatmap?chapter=electricity&lang=en`));
const row = heat.rows.find((r) => r.misconception_id === USED_UP);
check(heat.students_assessed === 1 && row?.students_confirmed === 1, `heatmap: "${row?.statement}" 1 of 1 confirmed`);

const evidence = await must(teacher(`/api/classes/${cls.id}/diagnoses?chapter=electricity&misconception=${USED_UP}`));
check(evidence.length === 1 && evidence[0].nickname === `asha-${rnd}`, `evidence: ${evidence[0]?.nickname} said "${evidence[0]?.quote}"`);
await must(teacher(`/api/diagnoses/${evidence[0].id}/label`, { verdict: 'agree' }, 'PUT'));
const relabelled = await must(teacher(`/api/classes/${cls.id}/heatmap?chapter=electricity`));
check(relabelled.rows.find((r) => r.misconception_id === USED_UP).agree === 1, 'teacher label recorded and counted');

const other = client();
await must(other('/api/auth/signup', { email: `other-${rnd}@example.com`, password: 'correct-horse-1' }));
check((await other(`/api/classes/${cls.id}/heatmap?chapter=electricity`)).status === 404, "another teacher cannot open this class's heatmap (RLS)");
check((await other(`/api/diagnoses/${evidence[0].id}/label`, { verdict: 'disagree' }, 'PUT')).status === 404, 'nor label its diagnoses');
check((await student(`/api/classes/${cls.id}/heatmap?chapter=electricity`)).status === 403, 'a student cannot open the heatmap');

console.log('\nall diagnosis end-to-end checks passed');
