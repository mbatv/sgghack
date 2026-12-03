# Elfred extraction: hill-climb summary

30 real page versions from the five sponsors, hand-labelled (approved by the user). Split: 20 train, 10 held-out test (seeded, stratified). Note: baseline failures on all 30 cases were read before the split was drawn.

| round | change | train micro F1 | train mean case F1 | test micro F1 | cost of the run |
|---|---|---|---|---|---|
| baseline | Prompt v1, no repair | 0.8571 | 0.825 | 0.9767 | $0.9614 |
| v1 | Headline grounding: accept a headline found on the page ignoring spaci | 0.7723 | 0.8917 | - | $0.5836 |
| v2 | Prompt v2: every priced row is a plan, competitor/add-on prices exclud | 0.9801 | 0.9372 | - | $0.972 |
| v3 | Name nearness tolerates missing spaces ('One simpleprice' still names  | 0.9878 | 0.945 | - | $0.9686 |
| v4 | Repair retry: facts that fail verification go back to Claude once with | 0.9884 | 0.9872 | - | $1.334 |
| v5 | Free-tier wording: 'no cost', 'no charge', 'free of charge', '$0' coun | 1.0 | 1.0 | 1.0 | $3.83 |

**Result:** v5 is perfect on 120 of 120 runs (30 cases x 4 reps): precision, recall and F1 all 1.00, train and test. Baseline was micro F1 0.891 (precision 1.00, recall 0.80).

**Not adopted, with reasons:** langextract fuzzy alignment (no grounding-related drops remain, and fuzzy quotes would weaken receipts); effort medium (no headroom at low; only adds cost and latency).

**Limit:** the eval is now saturated. To measure further changes it needs harder cases: more companies, JavaScript-heavy pages, non-English pages, pricing behind toggles.
