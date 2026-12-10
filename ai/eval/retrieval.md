# Retrieval eval (60 questions: 20 English, 20 Hindi, 20 Hinglish; notes are English)

Metric: is the right concept's note found? recall@1 / recall@3 / MRR. Embeddings: bge-m3.

| Search | all | en | hi | hinglish |
|---|---|---|---|---|
| hybrid | 0.82 / 0.98 / 0.90 | 1.00 / 1.00 / 1.00 | 0.75 / 1.00 / 0.86 | 0.70 / 0.95 / 0.83 |
| keyword | 0.50 / 0.60 / 0.55 | 0.80 / 1.00 / 0.90 | 0.00 / 0.00 / 0.00 | 0.70 / 0.80 / 0.76 |
| vector | 0.82 / 0.95 / 0.89 | 0.95 / 1.00 / 0.97 | 0.75 / 1.00 / 0.86 | 0.75 / 0.85 / 0.83 |
