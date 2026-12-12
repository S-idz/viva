# Product

## One line

Viva is a **spoken** science viva for Class 10 students (NCERT Science), in Hindi, English or Hinglish. It finds the exact concept where understanding stops.

## What it replaces

Today a Class 10 student revises by writing practice answers that nobody checks, tapping through MCQ apps, or reading answers aloud to a tutor who has no time to probe. Viva replaces all three with a short spoken viva.

How often: every chapter, every week, for 3.72 crore Class 9–10 students (UDISE+ 2024-25), with board exams in Feb–Mar.

## The two students it is built for

- **Priya** explains in her own words but gets stuck on a prerequisite (diffusion). A written test marks her "wrong on photosynthesis". Viva finds that the real gap is diffusion.
- **Rahul** recites the textbook fluently but can't apply it to a new situation. A written test marks him "right". Viva's apply question and own-words score expose the recitation.

Both are scripted as engine tests in `test/viva.test.js`.

## How a session goes

1. The examiner asks the student to **explain** a concept.
2. If the explanation holds, it asks them to **apply** it to a new situation.
3. If an answer breaks, it **goes back** down the prerequisites until it finds where understanding stops: the **stuck point**.
4. At the end the student gets:
   - **Concept score**: how much they understood.
   - **Own-words score**: how much was their own explanation rather than recited text.
   - The stuck point, and a spoken debrief with one thing to revise first.

The examiner never says "right" or "wrong" during the viva. It only acknowledges neutrally ("Theek hai.").

## Who pays (launch hypothesis)

- **Users**: Class 9–10 students, Hindi-belt state boards first (1.72 crore students, 46% of the segment).
- **Buyer**: private tutors and coaching batches. 37.8% of secondary students pay for tuition. Pricing is per batch, about ₹999/batch/month, or ₹50–99 per student per month.
- **Why tutors**: Viva gives them a per-student diagnostic they cannot produce by hand. It is not a classroom-management suite; tutor SaaS of that kind has failed before (Classplus).

Market sizing:

| Tier | Students | Value | How it's derived |
|---|---|---|---|
| TAM | 3.72 cr | ₹15,546 cr/yr spend pool | All Class 9–10 students × ₹4,183/yr tuition spend |
| SAM | 58 lakh | ₹689 cr/yr at ₹99/month | Hindi-belt 1.72 cr × 89.1% × 37.8% who pay for tuition |
| SOM | 1.5 lakh | ₹17.8 cr ARR at ₹99/month | 5,000 tutors × 30 students. The tutor count is an assumption |

## Competitors and the gap

- **Voice tutors that explain to the student**: PW AI Guru, YoLearn, Arivihan, Infinity Learn AINA, Gemini Guided Learning.
- **Oral assessment for higher education, in English**: Coraltalk, Socratic Mind, NYU Stern voice viva.
- **Prerequisite descent in text, with binary questions**: RPKT.

Nobody combines a spoken open explanation, prerequisite descent, Indian code-mix and two scores for school subjects. We claim to be "first for Indian school students", not "a new assessment idea".

## First release scope (Round 2)

> Record of the 30 Nov submission. Since then: 9 live chapters and topics of NCERT Class 10 Science (79 concepts, English and Hindi), voice input that sends on a pause, and, with the optional AI service, adult-held accounts with class codes, the Electricity wrong-ideas diagnosis, the teacher heatmap and 2-minute lessons.

| In the first release | Not in the first release |
|---|---|
| One chapter (Photosynthesis, 7 concepts) | More chapters, other subjects |
| Hindi / English / Hinglish | Certified Bengali, Marathi, others (the recogniser supports them; we haven't tested them) |
| Anonymous session ID | Sign-in, parent consent flow, tutor dashboard |
| Concept score + own-words score from the transcript | Prosody signals (hesitation, self-correction) |
| Phone browser, no install | Native app, WhatsApp, feature-phone calls |
