# Changesets

Every pull request that changes the pack adds one Markdown file here. Assay writes it for the contributions it prepares.

```md
---
"vnf-legal-compliance": minor
---

- New language id (Indonesian) for the word sets: 12 unreviewed terms, each with a golden case.
```

- The level follows `pack.json`: `major` when a schema or the meaning of a field changes, `minor` for terms, categories, exceptions, patterns or severities, `patch` for descriptions and golden cases.
- A changeset counts terms. It never names one.
- At release the maintainer rebuilds `terms/` (`npm run fetch-upstream`, `npm run import`), raises `version` and `released` in `pack.json` by the highest level, and removes the files.
