// Real-browser end-to-end check over the Chrome DevTools Protocol (no extra packages).
// Phone viewport, fake mic fed from a WAV, real hold-to-talk with pointer events.
// Collects console errors, uncaught exceptions and CSP/browser log entries; saves screenshots.
// Usage: node scripts/browser-check.mjs [baseUrl] [answer.wav] [outDir]
// Env CHROME=<path> overrides browser detection. Exits 1 on any console error, exception, CSP violation or failed step.
// Without a WAV, Chrome feeds a test tone as the mic (the turn then exercises the mishear/read-back path).
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { existsSync, mkdirSync } from "node:fs";
const [base = "http://localhost:3000", wav, out = join(tmpdir(), "viva-browser-check")] = process.argv.slice(2);
const chrome = process.env.CHROME || [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => existsSync(p));
if (!chrome) { console.error("No Chrome/Chromium/Edge found; set CHROME=<path>"); process.exit(2); }
mkdirSync(out, { recursive: true });
const PORT = 9300 + Math.floor(Math.random() * 600);
const profile = mkdtempSync(join(tmpdir(), 'viva-cdp-'));
const proc = spawn(chrome, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(wav ? [`--use-file-for-fake-audio-capture=${wav}`] : []),
  '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const log = (...a) => console.log(...a);

async function targets() {
  for (let i = 0; i < 150; i++) { // up to 30 s: Chrome can start slowly on CI runners
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(200);
  }
  throw new Error('chrome did not start');
}

const page = await targets();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  } else if (m.method === 'Runtime.exceptionThrown') {
    problems.push(`EXCEPTION ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
  } else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
    problems.push(`CONSOLE.${m.params.type} ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  } else if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level)) {
    problems.push(`LOG.${m.params.entry.level} [${m.params.entry.source}] ${m.params.entry.text} ${m.params.entry.url || ''}`);
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const n = ++id;
  pending.set(n, { resolve, reject });
  ws.send(JSON.stringify({ id: n, method, params }));
});
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, name), Buffer.from(data, 'base64'));
};
const waitFor = async (expr, ms, label) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await evaluate(expr)) return Date.now() - t0;
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${label}`);
};
const center = async (sel) => evaluate(`(() => { const el = document.querySelector('${sel}'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const mouse = (type, { x, y }) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'mouse' });

try {
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: base });
  await waitFor(`document.readyState === 'complete' && document.getElementById('chapter').options.length > 0`, 10_000, 'start screen');
  log('start screen ok; banner:', JSON.stringify(await evaluate(`document.getElementById('banner').hidden ? '' : document.getElementById('banner').textContent`)));
  await shot('1-start.png');

  const begin = await center('#begin');
  await mouse('mousePressed', begin);
  await mouse('mouseReleased', begin);
  await waitFor(`!document.getElementById('room').hidden`, 10_000, 'viva room');
  log('room ok; examiner:', (await evaluate(`document.getElementById('say').textContent`)).slice(0, 70));
  log('talk visible:', await evaluate(`!document.getElementById('talk').hidden`), '| typed visible:', await evaluate(`!document.getElementById('typed').hidden`));
  const ready = await waitFor(`!document.getElementById('talk').disabled`, 40_000, 'talk button enabled after opening line');
  log(`talk enabled after ${ready} ms (device voice duration or guard)`);
  await shot('2-room.png');

  // Keyless demo mode (what judges see first): no talk button, typed answers, keyword judge.
  if (await evaluate(`document.getElementById('talk').hidden`)) {
    await evaluate(`(() => { const i = document.getElementById('typedText'); i.value = 'plants sunlight carbon dioxide aur water se glucose banate hain aur oxygen release karte hain'; document.getElementById('typed').requestSubmit(); })()`);
    const t = await waitFor(`document.getElementById('heard').textContent.length > 0`, 15_000, 'typed turn');
    log(`demo mode: typed turn answered in ${t} ms; next:`, (await evaluate(`document.getElementById('say').textContent`)).slice(0, 80));
    log('node/phase:', await evaluate(`document.getElementById('nodeName').textContent + ' / ' + document.getElementById('phase').textContent`));
    await shot('3-demo-mode.png');
    throw Object.assign(new Error('done'), { demoDone: true });
  }

  // One tap to talk: tap once, speak (the WAV loops as mic input: speech, then a pause), and the
  // answer is sent on its own after the pause. Without a WAV, Chrome's test tone is a steady sound that
  // the detector hears as speech, so a second tap sends it early (the read-back path follows).
  const talk = await center('#talk');
  await mouse('mousePressed', talk);
  await mouse('mouseReleased', talk);
  log('recording after one tap:', await evaluate(`document.getElementById('talk').classList.contains('rec')`));
  if (!wav) {
    await sleep(1500);
    await mouse('mousePressed', talk);
    await mouse('mouseReleased', talk);
    await waitFor(`!document.getElementById('talk').classList.contains('rec')`, 5_000, 'second tap sends early');
    const t = await waitFor(`document.getElementById('heard').textContent.length > 0`, 30_000, 'turn after the second tap');
    log(`second tap sent the clip; reply after ${t} ms; examiner:`, (await evaluate(`document.getElementById('say').textContent`)).slice(0, 80));
    log('progress bar width:', await evaluate(`document.getElementById('trackFill').style.width`));
    throw Object.assign(new Error('done'), { demoDone: true });
  }
  const stopped = await waitFor(`!document.getElementById('talk').classList.contains('rec')`, 30_000, 'auto-send after the pause');
  log(`auto-sent after ${stopped} ms (speech + pause, no second tap)`);
  const t = await waitFor(`document.getElementById('heard').textContent.length > 0`, 30_000, 'transcript');
  log(`transcript after ${t} ms:`, JSON.stringify(await evaluate(`document.getElementById('heard').textContent`)));
  log('examiner next:', (await evaluate(`document.getElementById('say').textContent`)).slice(0, 90));
  log('node/phase:', await evaluate(`document.getElementById('nodeName').textContent + ' / ' + document.getElementById('phase').textContent`));
  log('progress bar width:', await evaluate(`document.getElementById('trackFill').style.width`));
  log('timing line hidden (no ?debug):', await evaluate(`document.getElementById('timing').hidden`));
  await shot('3-after-turn.png');
  const voices = await evaluate(`speechSynthesis.getVoices().map(v => v.lang).filter(l => /^(hi|en-IN)/.test(l)).join(',') || '(none in headless)'`);
  log('hi/en-IN voices in this browser:', voices);
} catch (err) {
  if (!err.demoDone) problems.push(`CHECK FAILED: ${err.message}`);
  await shot('error.png').catch(() => {});
} finally {
  log(problems.length ? `\nPROBLEMS (${problems.length}):\n- ${problems.join('\n- ')}` : '\nno console errors, exceptions or CSP violations');
  ws.close();
  proc.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(problems.length ? 1 : 0);
}
