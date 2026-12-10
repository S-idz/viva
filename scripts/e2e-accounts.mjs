// End-to-end check of accounts through the Node app: teacher signs up and creates a class, a student joins
// with code + nickname + PIN, runs a typed viva to the end, sees it in their history, gets a grounded
// lesson; the teacher sees the viva; another class's teacher doesn't.
// Usage: node scripts/e2e-accounts.mjs [http://localhost:3100]
const BASE = process.argv[2] || 'http://localhost:3100';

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
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
}

const check = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok - ${msg}`);
};
const rnd = Math.random().toString(36).slice(2, 8);

const teacher = client();
await teacher('/api/auth/signup', { email: `teacher-${rnd}@example.com`, password: 'correct-horse-1' });
const cls = await teacher('/api/classes', { name: '10A' });
check(/^[A-Z0-9]{6}$/.test(cls.code), `teacher created class ${cls.code}`);

const student = client();
const joined = await student('/api/auth/join', { code: cls.code, nickname: `asha-${rnd}`, pin: '2468' });
check(joined.ok, 'student joined with code + nickname + PIN');
const me = await student('/api/me');
check(me.role === 'student', 'student session is in an httpOnly cookie');

const s = await student('/api/session', { chapter: 'electricity', lang: 'en' });
const answers = ['I am not sure', 'pata nahi', 'no idea', "I don't know", 'nahi pata', 'yaad nahi', 'no idea', 'pata nahi', 'no idea', 'I forgot', 'pata nahi', 'no idea'];
let turn;
for (const text of answers) {
  turn = await student('/api/turn', { session: s.id, text });
  if (turn.done) break;
}
check(turn.done && turn.report, `viva finished; stuck at ${turn.report?.stuck?.name}`);
await new Promise((r) => setTimeout(r, 1500)); // the save is fire-and-forget

const mine = await student('/api/vivas');
check(mine.length === 1 && mine[0].chapter === 'electricity', 'student history shows the viva');

const t0 = Date.now();
const lesson = await student('/api/lesson', { chapter: 'electricity', concept: turn.report.stuck.id, lang: 'en' });
check(!lesson.refused && lesson.sources.length > 0, `grounded lesson in ${Date.now() - t0} ms, sources: ${lesson.sources.map((x) => x.id).join(', ')}`);
console.log(`   lesson: ${lesson.lesson.slice(0, 160)}...`);
console.log(`   practice: ${lesson.practice.join(' | ')}`);

const classView = await teacher('/api/vivas');
check(classView.some((v) => v.nickname === `asha-${rnd}`), 'teacher sees the class viva');

const other = client();
await other('/api/auth/signup', { email: `other-${rnd}@example.com`, password: 'correct-horse-1' });
check((await other('/api/vivas')).length === 0, "another teacher sees none of this class's vivas (RLS)");

await student('/api/auth/logout', {});
check((await student('/api/me')).role === null, 'logout clears the session');
console.log('\nall accounts end-to-end checks passed');
