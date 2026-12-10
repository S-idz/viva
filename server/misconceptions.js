// The misconception bank (content/misconceptions/<chapter>.json): named wrong ideas per concept, each
// with a discriminating probe question and an authored fix. Loaded and validated once at startup, so
// broken content stops the server at boot instead of crashing a student's viva.
//
// The AI service never reads these files: the server sends it the candidates for each answer. The
// examiner's probe questions and fixes always come from here, never from a model.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickLang } from './i18n.js';

const BILINGUAL = ['statement', 'probe', 'fix'];
const MAX_POOL = 60; // the AI service's request limit

export class Bank {
  constructor(chapter, items = []) {
    this.chapter = chapter.id;
    this.byId = new Map(items.map((m) => [m.id, m]));
    this.byConcept = new Map();
    for (const m of items) (this.byConcept.get(m.concept) ?? this.byConcept.set(m.concept, []).get(m.concept)).push(m);
    this.prereqs = new Map(chapter.nodes.map((n) => [n.id, n.prereqs]));
  }

  get size() {
    return this.byId.size;
  }

  get(id) {
    return typeof id === 'string' ? this.byId.get(id) : undefined;
  }

  // Candidates for one answer: the concept's own wrong ideas, then its direct prerequisites'. A wrong
  // idea often lives one level down (an answer on circuits can reveal a wrong idea about resistance).
  pool(conceptId) {
    const ids = [conceptId, ...(this.prereqs.get(conceptId) ?? [])];
    return ids.flatMap((c) => this.byConcept.get(c) ?? []).slice(0, MAX_POOL).map(toCandidate);
  }
}

// The shape the AI service expects (ai/app/judge.py Candidate). English statement: the judge reasons in
// English; the phrasings carry the student's languages.
export const toCandidate = (m) => ({ id: m.id, concept: m.concept, statement: m.statement.en, phrasings: m.phrasings.slice(0, 8) });

// One bilingual field of an entry in the session's language.
export const text = (m, field, lang) => m[field][pickLang(lang)] || m[field].en;

export function validateBank(bank, chapter) {
  const problems = [];
  const nodes = new Set(chapter.nodes.map((n) => n.id));
  const seen = new Set();
  if (bank.chapter !== chapter.id) problems.push(`chapter is "${bank.chapter}", expected "${chapter.id}"`);
  if (!Array.isArray(bank.items)) throw new Error(`misconceptions/${chapter.id}: items is not an array`);
  for (const m of bank.items) {
    const where = m?.id ?? '(no id)';
    if (typeof m?.id !== 'string' || !m.id) problems.push('entry without an id');
    else if (seen.has(m.id)) problems.push(`duplicate id "${m.id}"`);
    seen.add(m?.id);
    if (!nodes.has(m?.concept)) problems.push(`${where}: unknown concept "${m?.concept}"`);
    for (const f of BILINGUAL) if (typeof m?.[f]?.en !== 'string' || !m[f].en) problems.push(`${where}: ${f}.en missing`);
    if (!Array.isArray(m?.phrasings) || !m.phrasings.length) problems.push(`${where}: no phrasings`);
    if (typeof m?.right_answer !== 'string' || !m.right_answer) problems.push(`${where}: no right_answer`);
  }
  if (problems.length) throw new Error(`misconceptions/${chapter.id}: ${problems.join('; ')}`);
  return bank;
}

// A chapter with no bank file gets an empty bank: the viva runs exactly as before, without diagnosis.
export function loadBank(root, chapter) {
  const file = join(root, 'content', 'misconceptions', `${chapter.id}.json`);
  if (!existsSync(file)) return new Bank(chapter);
  const bank = validateBank(JSON.parse(readFileSync(file, 'utf8')), chapter);
  return new Bank(chapter, bank.items);
}
