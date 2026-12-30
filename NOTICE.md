# Notice

## Purpose

This pack exists to **detect** prohibited content so that platforms can review, block or mask it. It is a defensive tool.

- The term lists, patterns and rules are detection data. They are not statements, opinions or recommendations of Ledomark.
- No entry comes with a definition, an example of use or any persuasive text, and none should be added.
- Sentence-shaped claims are expressed as co-occurrence rules in `patterns.json`, so the pack holds no ready-made sentence.

## Not legal advice

- A match is a signal, not a finding that the law was broken.
- Legal bases are listed with their verification level in `legal-bases.json`. Only bases marked `verified: true` were read in the official text, and even those require a person to apply them to a case.

## Third-party data

Parts of this pack come from third-party lists under their own licenses. `ATTRIBUTION.md` lists each source, its license and the changes Ledomark made. The license texts are in `licenses/`.

## License of Ledomark data

- The files compiled for this pack (`seed/`, `categories.json`, `legal-bases.json`, `policy.json`, `normalization.json`, `exceptions.json`, `patterns.json`, `media-rules.json`, `golden/` and the documentation) are licensed under CC BY 4.0 (`LICENSE`).
- `terms/` combines them with the third-party lists. Each term names its sources, and each third-party source keeps its own license.
- Contributions are accepted under CC BY 4.0, each commit signed off under the Developer Certificate of Origin (`CONTRIBUTING.md`).
