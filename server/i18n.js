// Everything the examiner says that is not chapter content, in each supported language.
// Rules for these lines (and for content/*.json):
// - One language per line: plain English, or Hindi in Devanagari. Never Hindi in Latin script;
//   phone voices read it badly and it is hard to read on screen.
// - Gender-neutral: no gendered first-person verbs for the examiner (the voice may be male or
//   female) and none for the student. Hindi addresses the student as "आप".
// The student may still answer in any language or mix; the judge reads meaning, not script.

export const LANGS = ['en', 'hi'];
export const pickLang = (v) => (LANGS.includes(v) ? v : 'en');

const LINES = {
  en: {
    ack: 'Okay.',
    ackDontKnow: 'No problem.',
    transitions: {
      apply: 'Now think about a situation.',
      descend: "Let's look at something more basic first.",
      sibling: 'Next question.',
      resume: "Now, back to the main questions.",
    },
    probeIntro: 'One quick question on that.',
    wrongIdea: (s) => `Your answers suggested this idea: ${s} Here is how it really works.`,
    redirect: "Let's come back to the question.",
    probe: 'Can you explain that a little more, in your own words?',
    readbackHeard: (t) => `I heard: "${t}". Could you say that again?`,
    readbackNothing: "I couldn't hear that clearly. Could you say it again?",
    scores: (c, w) => `That's the end of your viva. Your understanding score is ${c} out of 10, and your own-words score is ${w} out of 10.`,
    stuck: (name) => `The hardest part for you was: ${name}.`,
    reviseHint: 'Start revising from there.',
    noGap: 'Well done, no major gaps found.',
  },
  hi: {
    ack: 'ठीक है।',
    ackDontKnow: 'कोई बात नहीं।',
    transitions: {
      apply: 'अब एक स्थिति के बारे में सोचिए।',
      descend: 'पहले एक बुनियादी बात देखते हैं।',
      sibling: 'अगला सवाल।',
      resume: 'अब मुख्य सवालों पर लौटते हैं।',
    },
    probeIntro: 'इसी पर एक छोटा सवाल।',
    wrongIdea: (s) => `आपके जवाबों से लगा कि आप यह मानते हैं: ${s} असल में यह ऐसे होता है।`,
    redirect: 'चलिए, सवाल पर वापस आते हैं।',
    probe: 'क्या आप इसे थोड़ा और अपने शब्दों में समझा सकते हैं?',
    readbackHeard: (t) => `मैंने सुना: "${t}"। क्या आप इसे एक बार फिर बोलेंगे?`,
    readbackNothing: 'ठीक से सुनाई नहीं दिया। क्या आप एक बार फिर बोलेंगे?',
    scores: (c, w) => `आपका वाइवा पूरा हुआ। समझ का स्कोर 10 में से ${c} है, और अपने शब्दों वाला स्कोर 10 में से ${w} है।`,
    stuck: (name) => `सबसे ज़्यादा मुश्किल यहाँ आई: ${name}।`,
    reviseHint: 'वहीं से दोबारा पढ़ना शुरू कीजिए।',
    noGap: 'बहुत बढ़िया, कोई बड़ी कमी नहीं मिली।',
  },
};

export const lines = (lang) => LINES[pickLang(lang)];

// A content field in the session's language: Hindi text lives under `hi` on the node or chapter.
export const loc = (obj, field, lang) => (lang === 'hi' && obj?.hi?.[field]) || obj?.[field];

// Text-to-speech fixes. "Viva" here is the English word (वाइवा), but Hindi voices read it as
// "विवाह" (marriage) and some English voices as "vee-va".
export function forSpeech(text, lang) {
  return String(text).replace(/\bviva\b/gi, lang === 'hi' ? 'वाइवा' : 'vaiva');
}
