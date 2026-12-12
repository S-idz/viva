// Everything the examiner says that is not chapter content, in each supported language, plus the
// language table itself. Rules for these lines (and for content/*.json):
// - One language per line, in that language's own script. Never an Indian language in Latin script:
//   phone voices read it badly and it is hard to read on screen.
// - Gender-neutral: no gendered first-person verbs for the examiner (the voice may be male or
//   female) and none for the student. The student is addressed with the respectful "you"
//   (आप, আপনি, तुम्ही, நீங்கள், మీరు, ನೀವು, നിങ്ങൾ, તમે, ਤੁਸੀਂ, ଆପଣ).
// - Digits stay as 0-9 in every language, so scores read the same on screen and in speech.
// The student may still answer in any language or mix; the judge reads meaning, not script.
// Status: English and Hindi checked; the other nine are drafts until a native speaker checks them.

// code: our id (ISO 639-1). bcp47: browser + speech-synthesis locale. sarvam: Sarvam API code
// (Odia is "od-IN" there, "or" in ISO). viva: how the word "viva" should be spelled for the voice.
export const LANGUAGES = [
  { code: 'en', name: 'English', bcp47: 'en-IN', sarvam: 'en-IN', viva: 'vaiva' },
  { code: 'hi', name: 'हिंदी', bcp47: 'hi-IN', sarvam: 'hi-IN', viva: 'वाइवा' },
  { code: 'bn', name: 'বাংলা', bcp47: 'bn-IN', sarvam: 'bn-IN', viva: 'ভাইভা' },
  { code: 'mr', name: 'मराठी', bcp47: 'mr-IN', sarvam: 'mr-IN', viva: 'व्हायवा' },
  { code: 'te', name: 'తెలుగు', bcp47: 'te-IN', sarvam: 'te-IN', viva: 'వైవా' },
  { code: 'ta', name: 'தமிழ்', bcp47: 'ta-IN', sarvam: 'ta-IN', viva: 'வைவா' },
  { code: 'gu', name: 'ગુજરાતી', bcp47: 'gu-IN', sarvam: 'gu-IN', viva: 'વાઇવા' },
  { code: 'kn', name: 'ಕನ್ನಡ', bcp47: 'kn-IN', sarvam: 'kn-IN', viva: 'ವೈವಾ' },
  { code: 'ml', name: 'മലയാളം', bcp47: 'ml-IN', sarvam: 'ml-IN', viva: 'വൈവ' },
  { code: 'or', name: 'ଓଡ଼ିଆ', bcp47: 'or-IN', sarvam: 'od-IN', viva: 'ଭାଇଭା' },
  { code: 'pa', name: 'ਪੰਜਾਬੀ', bcp47: 'pa-IN', sarvam: 'pa-IN', viva: 'ਵਾਈਵਾ' },
];
const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));

export const LANGS = LANGUAGES.map((l) => l.code);
export const pickLang = (v) => (BY_CODE.has(v) ? v : 'en');
export const langInfo = (code) => BY_CODE.get(pickLang(code));

const LINES = {
  en: {
    ack: 'Okay.',
    ackDontKnow: 'No problem.',
    transitions: {
      apply: 'Now think about a situation.',
      descend: "Let's look at something more basic first.",
      sibling: 'Next question.',
      resume: 'Now, back to the main questions.',
    },
    probeIntro: 'One quick question on that.',
    wrongIdea: (s) => `Your answers suggested this idea: ${s} Here is how it really works.`,
    redirect: "Let's come back to the question.",
    probe: 'Can you explain that a little more, in your own words?',
    readbackHeard: (t) => `I heard: "${t}". Could you say that again?`,
    readbackNothing: "I couldn't hear that clearly. Could you say it again?",
    scores: (c, w, n) => (n === 0 ? "That's the end of your viva. There isn't enough evidence for a score yet." : `That's the end of your viva. On the ${n} idea${n === 1 ? '' : 's'} checked, your understanding score is ${c} out of 10, and your own-words score is ${w} out of 10.`),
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
    scores: (c, w, n) => (n === 0 ? 'आपका वाइवा पूरा हुआ। स्कोर देने के लिए अभी पर्याप्त जानकारी नहीं है।' : `आपका वाइवा पूरा हुआ। जाँचे गए ${n} विचारों के आधार पर, समझ का स्कोर 10 में से ${c} है, और अपने शब्दों वाला स्कोर 10 में से ${w} है।`),
    stuck: (name) => `सबसे ज़्यादा मुश्किल यहाँ आई: ${name}।`,
    reviseHint: 'वहीं से दोबारा पढ़ना शुरू कीजिए।',
    noGap: 'बहुत बढ़िया, कोई बड़ी कमी नहीं मिली।',
  },
  bn: {
    ack: 'ঠিক আছে।',
    ackDontKnow: 'কোনো সমস্যা নেই।',
    transitions: {
      apply: 'এবার একটা পরিস্থিতির কথা ভাবুন।',
      descend: 'আগে একটা মৌলিক বিষয় দেখে নিই।',
      sibling: 'পরের প্রশ্ন।',
      resume: 'এবার মূল প্রশ্নগুলোতে ফিরে যাই।',
    },
    probeIntro: 'এই নিয়ে একটা ছোট প্রশ্ন।',
    wrongIdea: (s) => `আপনার উত্তর থেকে মনে হলো আপনি এটা ভাবেন: ${s} আসলে ব্যাপারটা এরকম।`,
    redirect: 'চলুন, প্রশ্নে ফিরে আসি।',
    probe: 'আপনি কি এটা নিজের কথায় আরেকটু বুঝিয়ে বলতে পারবেন?',
    readbackHeard: (t) => `আমি শুনলাম: "${t}"। আরেকবার বলবেন?`,
    readbackNothing: 'ঠিকমতো শুনতে পেলাম না। আরেকবার বলবেন?',
    scores: (c, w, n) => (n === 0 ? 'আপনার ভাইভা শেষ হলো। স্কোর দেওয়ার মতো যথেষ্ট তথ্য এখনও নেই।' : `আপনার ভাইভা শেষ হলো। যাচাই করা ${n}টি ধারণার ভিত্তিতে, বোঝার স্কোর 10-এর মধ্যে ${c}, আর নিজের কথায় বলার স্কোর 10-এর মধ্যে ${w}।`),
    stuck: (name) => `সবচেয়ে কঠিন লেগেছে: ${name}।`,
    reviseHint: 'ওখান থেকেই আবার পড়া শুরু করুন।',
    noGap: 'খুব ভালো, বড় কোনো ঘাটতি পাওয়া যায়নি।',
  },
  mr: {
    ack: 'ठीक आहे.',
    ackDontKnow: 'काही हरकत नाही.',
    transitions: {
      apply: 'आता एका परिस्थितीचा विचार करा.',
      descend: 'आधी एक मूलभूत गोष्ट पाहू या.',
      sibling: 'पुढचा प्रश्न.',
      resume: 'आता मुख्य प्रश्नांकडे परत जाऊ या.',
    },
    probeIntro: 'यावरच एक छोटा प्रश्न.',
    wrongIdea: (s) => `तुमच्या उत्तरांवरून असं वाटलं की तुम्ही हे मानता: ${s} प्रत्यक्षात हे असं होतं.`,
    redirect: 'चला, प्रश्नाकडे परत येऊ या.',
    probe: 'तुम्ही हे तुमच्या शब्दांत थोडं अधिक समजावून सांगू शकाल का?',
    readbackHeard: (t) => `मी ऐकलं: "${t}". तुम्ही हे पुन्हा एकदा सांगाल का?`,
    readbackNothing: 'नीट ऐकू आलं नाही. पुन्हा एकदा सांगाल का?',
    scores: (c, w, n) => (n === 0 ? 'तुमचा व्हायवा पूर्ण झाला. स्कोअर देण्यासाठी अजून पुरेशी माहिती नाही.' : `तुमचा व्हायवा पूर्ण झाला. तपासलेल्या ${n} कल्पनांवर आधारित, समजुतीचा स्कोअर 10 पैकी ${c} आहे, आणि स्वतःच्या शब्दांचा स्कोअर 10 पैकी ${w} आहे.`),
    stuck: (name) => `सर्वात जास्त अडचण इथे आली: ${name}.`,
    reviseHint: 'तिथूनच पुन्हा अभ्यास सुरू करा.',
    noGap: 'छान, कोणतीही मोठी कमतरता आढळली नाही.',
  },
  te: {
    ack: 'సరే.',
    ackDontKnow: 'పరవాలేదు.',
    transitions: {
      apply: 'ఇప్పుడు ఒక సందర్భం గురించి ఆలోచించండి.',
      descend: 'ముందుగా ఒక ప్రాథమిక విషయం చూద్దాం.',
      sibling: 'తదుపరి ప్రశ్న.',
      resume: 'ఇప్పుడు ముఖ్య ప్రశ్నలకు తిరిగి వెళ్దాం.',
    },
    probeIntro: 'దీనిపై ఒక చిన్న ప్రశ్న.',
    wrongIdea: (s) => `మీ జవాబులను బట్టి మీరు ఇలా అనుకుంటున్నట్టు అనిపించింది: ${s} నిజానికి ఇది ఇలా జరుగుతుంది.`,
    redirect: 'ప్రశ్న దగ్గరకు తిరిగి వద్దాం.',
    probe: 'దీన్ని మీ సొంత మాటల్లో ఇంకొంచెం వివరించగలరా?',
    readbackHeard: (t) => `నేను విన్నది: "${t}". దీన్ని మళ్ళీ ఒకసారి చెప్పగలరా?`,
    readbackNothing: 'సరిగ్గా వినిపించలేదు. మళ్ళీ ఒకసారి చెప్పగలరా?',
    scores: (c, w, n) => (n === 0 ? 'మీ వైవా పూర్తయింది. స్కోరు ఇవ్వడానికి ఇంకా తగినంత సమాచారం లేదు.' : `మీ వైవా పూర్తయింది. పరిశీలించిన ${n} అంశాల ఆధారంగా, అవగాహన స్కోరు 10కి ${c}, సొంత మాటల స్కోరు 10కి ${w}.`),
    stuck: (name) => `మీకు అన్నిటికంటే కష్టంగా అనిపించింది: ${name}.`,
    reviseHint: 'అక్కడి నుంచే మళ్ళీ చదవడం మొదలుపెట్టండి.',
    noGap: 'చాలా బాగుంది, పెద్ద లోపాలు ఏవీ కనిపించలేదు.',
  },
  ta: {
    ack: 'சரி.',
    ackDontKnow: 'பரவாயில்லை.',
    transitions: {
      apply: 'இப்போது ஒரு சூழ்நிலையைப் பற்றி யோசியுங்கள்.',
      descend: 'முதலில் ஒரு அடிப்படை விஷயத்தைப் பார்ப்போம்.',
      sibling: 'அடுத்த கேள்வி.',
      resume: 'இப்போது முக்கிய கேள்விகளுக்குத் திரும்புவோம்.',
    },
    probeIntro: 'இதைப் பற்றி ஒரு சிறிய கேள்வி.',
    wrongIdea: (s) => `உங்கள் பதில்களிலிருந்து நீங்கள் இப்படி நினைப்பதாகத் தெரிகிறது: ${s} உண்மையில் இது இப்படித்தான் நடக்கிறது.`,
    redirect: 'கேள்விக்குத் திரும்புவோம்.',
    probe: 'இதை உங்கள் சொந்த வார்த்தைகளில் இன்னும் கொஞ்சம் விளக்க முடியுமா?',
    readbackHeard: (t) => `நான் கேட்டது: "${t}". இதை மீண்டும் ஒருமுறை சொல்ல முடியுமா?`,
    readbackNothing: 'சரியாகக் கேட்கவில்லை. மீண்டும் ஒருமுறை சொல்ல முடியுமா?',
    scores: (c, w, n) => (n === 0 ? 'உங்கள் வைவா முடிந்தது. மதிப்பெண் தர இன்னும் போதுமான தகவல் இல்லை.' : `உங்கள் வைவா முடிந்தது. சரிபார்க்கப்பட்ட ${n} கருத்துகளின் அடிப்படையில், புரிதல் மதிப்பெண் 10-க்கு ${c}, சொந்த வார்த்தைகள் மதிப்பெண் 10-க்கு ${w}.`),
    stuck: (name) => `உங்களுக்கு மிகவும் கடினமாக இருந்தது: ${name}.`,
    reviseHint: 'அங்கிருந்தே மீண்டும் படிக்கத் தொடங்குங்கள்.',
    noGap: 'மிக நன்று, பெரிய குறைகள் எதுவும் இல்லை.',
  },
  gu: {
    ack: 'સારું.',
    ackDontKnow: 'કંઈ વાંધો નહીં.',
    transitions: {
      apply: 'હવે એક પરિસ્થિતિ વિશે વિચારો.',
      descend: 'પહેલાં એક પાયાની વાત જોઈએ.',
      sibling: 'આગળનો પ્રશ્ન.',
      resume: 'હવે મુખ્ય પ્રશ્નો પર પાછા જઈએ.',
    },
    probeIntro: 'આના પર જ એક નાનો પ્રશ્ન.',
    wrongIdea: (s) => `તમારા જવાબો પરથી લાગ્યું કે તમે આવું માનો છો: ${s} હકીકતમાં આ આ રીતે થાય છે.`,
    redirect: 'ચાલો, પ્રશ્ન પર પાછા આવીએ.',
    probe: 'શું તમે આને તમારા પોતાના શબ્દોમાં થોડું વધુ સમજાવી શકો?',
    readbackHeard: (t) => `મેં સાંભળ્યું: "${t}". શું તમે આ ફરી એક વાર કહેશો?`,
    readbackNothing: 'બરાબર સંભળાયું નહીં. શું તમે ફરી એક વાર કહેશો?',
    scores: (c, w, n) => (n === 0 ? 'તમારો વાઇવા પૂરો થયો. સ્કોર આપવા માટે હજી પૂરતી માહિતી નથી.' : `તમારો વાઇવા પૂરો થયો. ચકાસેલા ${n} વિચારોના આધારે, સમજણનો સ્કોર 10 માંથી ${c} છે, અને પોતાના શબ્દોનો સ્કોર 10 માંથી ${w} છે.`),
    stuck: (name) => `સૌથી વધુ મુશ્કેલી અહીં પડી: ${name}.`,
    reviseHint: 'ત્યાંથી જ ફરી વાંચવાનું શરૂ કરો.',
    noGap: 'ખૂબ સરસ, કોઈ મોટી ખામી મળી નથી.',
  },
  kn: {
    ack: 'ಸರಿ.',
    ackDontKnow: 'ಪರವಾಗಿಲ್ಲ.',
    transitions: {
      apply: 'ಈಗ ಒಂದು ಸನ್ನಿವೇಶದ ಬಗ್ಗೆ ಯೋಚಿಸಿ.',
      descend: 'ಮೊದಲು ಒಂದು ಮೂಲಭೂತ ವಿಷಯವನ್ನು ನೋಡೋಣ.',
      sibling: 'ಮುಂದಿನ ಪ್ರಶ್ನೆ.',
      resume: 'ಈಗ ಮುಖ್ಯ ಪ್ರಶ್ನೆಗಳಿಗೆ ಹಿಂತಿರುಗೋಣ.',
    },
    probeIntro: 'ಇದರ ಬಗ್ಗೆ ಒಂದು ಚಿಕ್ಕ ಪ್ರಶ್ನೆ.',
    wrongIdea: (s) => `ನಿಮ್ಮ ಉತ್ತರಗಳಿಂದ ನೀವು ಹೀಗೆ ಭಾವಿಸುತ್ತೀರಿ ಎಂದು ಅನಿಸಿತು: ${s} ನಿಜವಾಗಿ ಇದು ಹೀಗೆ ನಡೆಯುತ್ತದೆ.`,
    redirect: 'ಪ್ರಶ್ನೆಗೆ ಹಿಂತಿರುಗೋಣ.',
    probe: 'ಇದನ್ನು ನಿಮ್ಮ ಸ್ವಂತ ಮಾತುಗಳಲ್ಲಿ ಇನ್ನೂ ಸ್ವಲ್ಪ ವಿವರಿಸಬಹುದೇ?',
    readbackHeard: (t) => `ನಾನು ಕೇಳಿದ್ದು: "${t}". ಇದನ್ನು ಇನ್ನೊಮ್ಮೆ ಹೇಳಬಹುದೇ?`,
    readbackNothing: 'ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ. ಇನ್ನೊಮ್ಮೆ ಹೇಳಬಹುದೇ?',
    scores: (c, w, n) => (n === 0 ? 'ನಿಮ್ಮ ವೈವಾ ಮುಗಿಯಿತು. ಅಂಕ ನೀಡಲು ಇನ್ನೂ ಸಾಕಷ್ಟು ಮಾಹಿತಿ ಇಲ್ಲ.' : `ನಿಮ್ಮ ವೈವಾ ಮುಗಿಯಿತು. ಪರಿಶೀಲಿಸಿದ ${n} ವಿಚಾರಗಳ ಆಧಾರದಲ್ಲಿ, ತಿಳುವಳಿಕೆಯ ಅಂಕ 10ಕ್ಕೆ ${c}, ಸ್ವಂತ ಮಾತುಗಳ ಅಂಕ 10ಕ್ಕೆ ${w}.`),
    stuck: (name) => `ನಿಮಗೆ ಅತ್ಯಂತ ಕಷ್ಟವಾದದ್ದು: ${name}.`,
    reviseHint: 'ಅಲ್ಲಿಂದಲೇ ಮತ್ತೆ ಓದಲು ಪ್ರಾರಂಭಿಸಿ.',
    noGap: 'ತುಂಬಾ ಚೆನ್ನಾಗಿದೆ, ದೊಡ್ಡ ಕೊರತೆಗಳೇನೂ ಕಂಡುಬಂದಿಲ್ಲ.',
  },
  ml: {
    ack: 'ശരി.',
    ackDontKnow: 'സാരമില്ല.',
    transitions: {
      apply: 'ഇനി ഒരു സാഹചര്യത്തെക്കുറിച്ച് ആലോചിക്കൂ.',
      descend: 'ആദ്യം ഒരു അടിസ്ഥാന കാര്യം നോക്കാം.',
      sibling: 'അടുത്ത ചോദ്യം.',
      resume: 'ഇനി പ്രധാന ചോദ്യങ്ങളിലേക്ക് തിരിച്ചുപോകാം.',
    },
    probeIntro: 'ഇതിനെക്കുറിച്ച് ഒരു ചെറിയ ചോദ്യം.',
    wrongIdea: (s) => `നിങ്ങളുടെ ഉത്തരങ്ങളിൽ നിന്ന് നിങ്ങൾ ഇങ്ങനെ കരുതുന്നതായി തോന്നി: ${s} യഥാർത്ഥത്തിൽ ഇത് ഇങ്ങനെയാണ് സംഭവിക്കുന്നത്.`,
    redirect: 'ചോദ്യത്തിലേക്ക് തിരിച്ചുവരാം.',
    probe: 'ഇത് നിങ്ങളുടെ സ്വന്തം വാക്കുകളിൽ കുറച്ചുകൂടി വിശദീകരിക്കാമോ?',
    readbackHeard: (t) => `ഞാൻ കേട്ടത്: "${t}". ഇത് ഒരിക്കൽ കൂടി പറയാമോ?`,
    readbackNothing: 'ശരിയായി കേട്ടില്ല. ഒരിക്കൽ കൂടി പറയാമോ?',
    scores: (c, w, n) => (n === 0 ? 'നിങ്ങളുടെ വൈവ പൂർത്തിയായി. സ്കോർ നൽകാൻ ഇതുവരെ മതിയായ വിവരമില്ല.' : `നിങ്ങളുടെ വൈവ പൂർത്തിയായി. പരിശോധിച്ച ${n} ആശയങ്ങളുടെ അടിസ്ഥാനത്തിൽ, മനസ്സിലാക്കലിന്റെ സ്കോർ 10-ൽ ${c}, സ്വന്തം വാക്കുകളുടെ സ്കോർ 10-ൽ ${w}.`),
    stuck: (name) => `നിങ്ങൾക്ക് ഏറ്റവും പ്രയാസം തോന്നിയത്: ${name}.`,
    reviseHint: 'അവിടെ നിന്നുതന്നെ വീണ്ടും പഠിച്ചു തുടങ്ങൂ.',
    noGap: 'വളരെ നല്ലത്, വലിയ കുറവുകളൊന്നും കണ്ടില്ല.',
  },
  or: {
    ack: 'ଠିକ୍ ଅଛି।',
    ackDontKnow: 'କିଛି ଅସୁବିଧା ନାହିଁ।',
    transitions: {
      apply: 'ଏବେ ଗୋଟିଏ ପରିସ୍ଥିତି ବିଷୟରେ ଭାବନ୍ତୁ।',
      descend: 'ପ୍ରଥମେ ଗୋଟିଏ ମୌଳିକ କଥା ଦେଖିବା।',
      sibling: 'ପରବର୍ତ୍ତୀ ପ୍ରଶ୍ନ।',
      resume: 'ଏବେ ମୁଖ୍ୟ ପ୍ରଶ୍ନଗୁଡ଼ିକୁ ଫେରିବା।',
    },
    probeIntro: 'ଏହି ବିଷୟରେ ଗୋଟିଏ ଛୋଟ ପ୍ରଶ୍ନ।',
    wrongIdea: (s) => `ଆପଣଙ୍କ ଉତ୍ତରରୁ ଲାଗିଲା ଯେ ଆପଣ ଏପରି ଭାବନ୍ତି: ${s} ପ୍ରକୃତରେ ଏହା ଏପରି ହୁଏ।`,
    redirect: 'ଚାଲନ୍ତୁ, ପ୍ରଶ୍ନକୁ ଫେରିବା।',
    probe: 'ଆପଣ ଏହାକୁ ନିଜ ଶବ୍ଦରେ ଆଉ ଟିକେ ବୁଝାଇ ପାରିବେ କି?',
    readbackHeard: (t) => `ମୁଁ ଶୁଣିଲି: "${t}"। ଆଉ ଥରେ କହିବେ କି?`,
    readbackNothing: 'ଠିକ୍ ଭାବେ ଶୁଣିପାରିଲି ନାହିଁ। ଆଉ ଥରେ କହିବେ କି?',
    scores: (c, w, n) => (n === 0 ? 'ଆପଣଙ୍କ ଭାଇଭା ଶେଷ ହେଲା। ସ୍କୋର ଦେବା ପାଇଁ ଏପର୍ଯ୍ୟନ୍ତ ଯଥେଷ୍ଟ ସୂଚନା ନାହିଁ।' : `ଆପଣଙ୍କ ଭାଇଭା ଶେଷ ହେଲା। ଯାଞ୍ଚ ହୋଇଥିବା ${n}ଟି ଧାରଣା ଆଧାରରେ, ବୁଝିବାର ସ୍କୋର 10 ମଧ୍ୟରୁ ${c}, ଏବଂ ନିଜ ଶବ୍ଦରେ କହିବାର ସ୍କୋର 10 ମଧ୍ୟରୁ ${w}।`),
    stuck: (name) => `ସବୁଠାରୁ ଅଧିକ କଷ୍ଟ ଏଠାରେ ହେଲା: ${name}।`,
    reviseHint: 'ସେଠାରୁ ହିଁ ପୁଣି ପଢ଼ିବା ଆରମ୍ଭ କରନ୍ତୁ।',
    noGap: 'ବହୁତ ଭଲ, କୌଣସି ବଡ଼ ତ୍ରୁଟି ମିଳିଲା ନାହିଁ।',
  },
  pa: {
    ack: 'ਠੀਕ ਹੈ।',
    ackDontKnow: 'ਕੋਈ ਗੱਲ ਨਹੀਂ।',
    transitions: {
      apply: 'ਹੁਣ ਇੱਕ ਸਥਿਤੀ ਬਾਰੇ ਸੋਚੋ।',
      descend: 'ਪਹਿਲਾਂ ਇੱਕ ਬੁਨਿਆਦੀ ਗੱਲ ਵੇਖੀਏ।',
      sibling: 'ਅਗਲਾ ਸਵਾਲ।',
      resume: 'ਹੁਣ ਮੁੱਖ ਸਵਾਲਾਂ ਵੱਲ ਵਾਪਸ ਚੱਲੀਏ।',
    },
    probeIntro: 'ਇਸੇ ਬਾਰੇ ਇੱਕ ਛੋਟਾ ਸਵਾਲ।',
    wrongIdea: (s) => `ਤੁਹਾਡੇ ਜਵਾਬਾਂ ਤੋਂ ਲੱਗਿਆ ਕਿ ਤੁਸੀਂ ਇਹ ਮੰਨਦੇ ਹੋ: ${s} ਅਸਲ ਵਿੱਚ ਇਹ ਇਸ ਤਰ੍ਹਾਂ ਹੁੰਦਾ ਹੈ।`,
    redirect: 'ਚਲੋ, ਸਵਾਲ ਵੱਲ ਵਾਪਸ ਆਈਏ।',
    probe: 'ਕੀ ਤੁਸੀਂ ਇਸ ਨੂੰ ਆਪਣੇ ਸ਼ਬਦਾਂ ਵਿੱਚ ਥੋੜ੍ਹਾ ਹੋਰ ਸਮਝਾ ਸਕਦੇ ਹੋ?',
    readbackHeard: (t) => `ਮੈਂ ਸੁਣਿਆ: "${t}"। ਕੀ ਤੁਸੀਂ ਇਹ ਇੱਕ ਵਾਰ ਫਿਰ ਬੋਲੋਗੇ?`,
    readbackNothing: 'ਠੀਕ ਤਰ੍ਹਾਂ ਸੁਣਾਈ ਨਹੀਂ ਦਿੱਤਾ। ਕੀ ਤੁਸੀਂ ਇੱਕ ਵਾਰ ਫਿਰ ਬੋਲੋਗੇ?',
    scores: (c, w, n) => (n === 0 ? 'ਤੁਹਾਡਾ ਵਾਈਵਾ ਪੂਰਾ ਹੋਇਆ। ਸਕੋਰ ਦੇਣ ਲਈ ਅਜੇ ਕਾਫ਼ੀ ਜਾਣਕਾਰੀ ਨਹੀਂ ਹੈ।' : `ਤੁਹਾਡਾ ਵਾਈਵਾ ਪੂਰਾ ਹੋਇਆ। ਜਾਂਚੇ ਗਏ ${n} ਵਿਚਾਰਾਂ ਦੇ ਆਧਾਰ 'ਤੇ, ਸਮਝ ਦਾ ਸਕੋਰ 10 ਵਿੱਚੋਂ ${c} ਹੈ, ਅਤੇ ਆਪਣੇ ਸ਼ਬਦਾਂ ਵਾਲਾ ਸਕੋਰ 10 ਵਿੱਚੋਂ ${w} ਹੈ।`),
    stuck: (name) => `ਸਭ ਤੋਂ ਵੱਧ ਮੁਸ਼ਕਲ ਇੱਥੇ ਆਈ: ${name}।`,
    reviseHint: 'ਉੱਥੋਂ ਹੀ ਦੁਬਾਰਾ ਪੜ੍ਹਨਾ ਸ਼ੁਰੂ ਕਰੋ।',
    noGap: 'ਬਹੁਤ ਵਧੀਆ, ਕੋਈ ਵੱਡੀ ਕਮੀ ਨਹੀਂ ਮਿਲੀ।',
  },
};

export const lines = (lang) => LINES[pickLang(lang)];

// A content field in the session's language. Translations live under the language code on the node
// or chapter (node.hi.name, node.ta.explain_q, ...); English is the field itself and the fallback.
export const loc = (obj, field, lang) => (lang !== 'en' && obj?.[lang]?.[field]) || obj?.[field];

// Text-to-speech fixes. "Viva" here is the English word, but Hindi voices read "विवा" as "विवाह"
// (marriage) and some English voices say "vee-va": every language gets its own spelling.
export function forSpeech(text, lang) {
  return String(text).replace(/\bviva\b/gi, langInfo(lang).viva);
}
