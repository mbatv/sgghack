# Metrics
- **F1** (headline): harmonic mean of precision and recall over facts in one page version.
- **Precision**: kept facts that match a labelled required/optional fact, over all kept facts. Competitor prices, people's names, wrong plans count against it.
- **Recall**: required labelled facts found, over required facts. Pages whose correct answer is "nothing" score 1 when nothing (or only optional facts) is kept.
- Matching: plans by price (amount, percentage) and name (fuzzy >= 80, or >= 50 when the price matches exactly); customers by name (fuzzy >= 90); headlines by similarity >= 80 to any accepted variant. Claude Sonnet 5.5 decides only names in the 40-90 similarity band.
