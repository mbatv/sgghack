# Design notes (Elfred web)

Research on landing pages of tools investors and builders actually use (Linear, Harmonic, Attio, Granola), Dec 2026.

- Headlines name the category in 4–7 words ("The startup discovery engine", "The AI notepad for back-to-back meetings"). No slogan, no adjectives.
- The supporting line is one short sentence of facts, often with a contrast ("Notes, actions and memory. Without a meeting bot.").
- Harmonic opens its story with three short sentences stating the problem before any feature. Ours: decks make claims, nobody checks them, websites change quietly.
- Attio shows the product with real-looking signals (named companies, amounts, timestamps) rather than grey placeholders. Our console and Time Machine diff do the same with one consistent fictional company, Sledway.
- Usage numbers (Attio: tool calls per month) are shown only when true. We have none yet, so we show per-run measurements (sources, pages read, ms) instead of invented totals.
- Zero or one call to action in the hero; the product view carries the first screen.
- Every section adds new information. A section that repeats the hero in another layout reads as filler, which is why the old four-step strip was replaced by the interactive Time Machine diff.
- Technical feel comes from real mechanics (tool calls, timings, diffs, confidence), never from monospace used as decoration. Mono is kept for literal code only.
- Motion is one authored moment per screen (the agent run, the history scrub), not entrance animation on everything.
- House rules from the design-taste skill: no gradients except the requested aurora, no shadows at rest, no eyebrows, no emoji as icons, two typefaces (Unbounded, Onest).
- Christmas skin is a joke layer on the same product: labels and atmosphere change, structure and facts do not.
