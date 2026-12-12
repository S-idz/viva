// Screen text: every language has every key, functions take the same arguments as English, and
// each language stays in its own script with digits 0-9 (no Latin-script Hindi, no ७).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { STR, LANGUAGES } from '../public/strings.js';
import { LANGUAGES as SERVER_LANGUAGES } from '../server/i18n.js';

// Letters (and combining marks) each language may use. Punctuation, symbols and digits are checked separately.
const SCRIPT = {
  en: /[A-Za-z]/u,
  hi: /[ऀ-ॿ]/u,
  mr: /[ऀ-ॿ]/u,
  bn: /[ঀ-৿]/u,
  pa: /[਀-੿]/u,
  gu: /[઀-૿]/u,
  or: /[଀-୿]/u,
  ta: /[஀-௿]/u,
  te: /[ఀ-౿]/u,
  kn: /[ಀ-೿]/u,
  ml: /[ഀ-ൿ]/u,
};
// Latin words allowed inside an Indian-language string: the brand, acronyms, a unit, an example class name.
const ALLOWED_LATIN = /\b(?:Viva|AI|HTTPS|https|PIN|CO2|10A|s)\b/g;

const en = STR.en;
const keys = Object.keys(en);

// Every value as the screen would show it: strings as-is, functions called with 1s and with 2s
// (so both singular/plural and empty/non-empty branches are seen). Arguments are digits on purpose.
function rendered(value) {
  if (typeof value !== 'function') return [value];
  return [1, 2].map((n) => value(...Array.from({ length: value.length }, () => n)));
}

test('the client language table matches server/i18n.js', () => {
  assert.deepEqual(
    LANGUAGES.map(({ code, name, bcp47, viva }) => ({ code, name, bcp47, viva })),
    SERVER_LANGUAGES.map(({ code, name, bcp47, viva }) => ({ code, name, bcp47, viva })),
  );
  assert.deepEqual(Object.keys(STR), LANGUAGES.map((l) => l.code), 'one STR block per language, same order');
  assert.deepEqual(LANGUAGES.filter((l) => l.checked).map((l) => l.code), ['en', 'hi'], 'only English and Hindi are checked');
});

for (const { code } of LANGUAGES) {
  test(`${code}: every English key, no extra keys, same kind and arity`, () => {
    const block = STR[code];
    const missing = keys.filter((k) => !(k in block));
    const extra = Object.keys(block).filter((k) => !(k in en));
    assert.deepEqual(missing, [], `${code} is missing keys`);
    assert.deepEqual(extra, [], `${code} has keys English does not have`);
    for (const k of keys) {
      const v = block[k];
      assert.equal(typeof v, typeof en[k], `${code}.${k}: string vs function`);
      if (typeof v === 'function') assert.equal(v.length, en[k].length, `${code}.${k}: takes ${v.length} arguments, English takes ${en[k].length}`);
      for (const out of rendered(v)) {
        assert.equal(typeof out, 'string', `${code}.${k} must give a string`);
        assert.ok(out.trim().length > 0, `${code}.${k} is empty`);
      }
    }
  });

  test(`${code}: own script only, digits 0-9`, () => {
    const own = SCRIPT[code];
    for (const k of keys) {
      for (const out of rendered(STR[code][k])) {
        const text = code === 'en' ? out : out.replace(ALLOWED_LATIN, '');
        for (const ch of text) {
          if (/\p{Nd}/u.test(ch)) assert.match(ch, /[0-9]/, `${code}.${k}: digit "${ch}" is not 0-9 in "${out}"`);
          else if (/[\p{L}\p{M}]/u.test(ch)) assert.match(ch, own, `${code}.${k}: "${ch}" (U+${ch.codePointAt(0).toString(16).toUpperCase()}) is not in the ${code} script, in "${out}"`);
        }
      }
    }
  });
}

test('the word "viva" is never spelled विवा (Hindi voices read it as विवाह)', () => {
  for (const { code } of LANGUAGES) {
    for (const k of keys) for (const out of rendered(STR[code][k])) assert.ok(!out.includes('विवा'), `${code}.${k}: "${out}"`);
  }
});
