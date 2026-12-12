# Demo script

## Video (≤ 3:00, real students, real phone, subtitles throughout)

The hero is the **descent to a stuck point**. Never call it a quiz.

| Time | Shot |
|---|---|
| 0:00–0:15 | A student reads the photosynthesis paragraph aloud fluently. Off camera: "Plant ko ek hafte dark room mein rakhoge to kya hoga?" Silence. |
| 0:15–0:25 | Card + voice: "Today she revises by writing answers nobody checks. Viva asks her to explain, then finds where it stops." |
| 0:25–2:05 | One session, phone screen + face. On-screen labels as the engine moves: `FOLLOW-UP · real-life question` → "pata nahi" → `BACK TO BASICS → Diffusion` → `REVISE FIRST · Diffusion`. One mishear → read-back → correction. Debrief spoken. Both scores. |
| 2:05–2:30 | Second student, 20 s: a fluent answer, then the apply probe fails. "Can say it, can't use it." |
| 2:30–2:50 | "₹0 on the free stack. English and Hindi checked by the team. Next: a consented pilot with real students." (No real students have been tested yet: do not claim it.) |
| 2:50–3:00 | `docker compose up` → main screen → repo link. |

Several takes are fine. Use first names only, with parental consent, and upload unlisted.

## Live demo (finale)

Run the `stage-ui` build. The public Render link runs older code.

1. Open the app, tap Photosynthesis, then Start viva. There is no button to hold: the mic opens by itself after each question, and a pause sends the answer.
2. Explain: "plants sunlight aur carbon dioxide aur water se glucose banate hain".
3. Real-life question: "pata nahi". The screen shows `BACK TO BASICS → Light energy and chlorophyll`.
4. "chlorophyll light energy absorb karta hai aur chemical energy banti hai", then "kyunki white part mein chlorophyll nahi hota to light absorb nahi hoti".
5. "pata nahi" on carbon dioxide entry, then "pata nahi" on diffusion. The screen shows `BACK TO BASICS → Diffusion`.
6. Answer, or say "pata nahi", on the water and starch questions. The result says "Start revising here: Diffusion", with both scores and the spoken debrief.
7. With the Groq key the exact path can differ. Rehearse on the real setup.
8. Backup if the network fails: the keyless demo mode with typed answers, or the frozen `stage` build.
