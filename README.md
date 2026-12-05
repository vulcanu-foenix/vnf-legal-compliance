# VNF Legal & Compliance

Detection data for prohibited content: terms by language, content categories, legal bases, the policy that turns a match into a decision, normalization, exceptions, co-occurrence patterns, rules for images, audio and video, and golden cases. The data is licensed under CC BY 4.0; third-party lists keep their own licenses (see [ATTRIBUTION.md](ATTRIBUTION.md)).

This repository holds data only. The matcher that applies it (VNF Legal) is closed and ships with Assay, whose Legal & Compliance part checks text with this pack.

## Contents

| Path | What it holds |
| --- | --- |
| `pack.json` | Name, version (semver) and release date of the pack. |
| `categories.json` | 14 content categories, the severity scale 1–4 and the default action of each level (`mask`, `review`, `block`). |
| `legal-bases.json` | Legal bases by kind (`prohibition`, `obligation`, `sanction`) and status (`in-force`, `partially-repealed`, `repealed`), with how and when each was verified. Only a verified prohibition in force turns a decision into a legal finding. |
| `policy.json` | From signals to decisions: caps by category, surfaces (chat, listing, tools…), outcomes, language context. |
| `terms/<language>.json` | Generated. Every term with its category, severity, sources, and `ambiguous` or `reviewed: false` marks. `terms/index.json` counts them. |
| `seed/<language>.internal.json` | Lists compiled for this pack (Vietnamese, a Russian supplement) and contributed languages. Edit these, never `terms/`. |
| `sources.json` | Every source with its license, pinned revision and attribution; `excludeUpstream` drops ordinary words the upstream lists carry. |
| `normalization.json` | Diacritics, tone placement, leetspeak, teencode, confusable letters, VIQR, invisible characters; `substringLanguages` for scripts written without spaces. |
| `exceptions.json` | Common phrases that contain a term and must not match. |
| `patterns.json` | Co-occurrence rules, used instead of sentence-shaped terms. |
| `media-rules.json` | Rules for images, audio and video. |
| `golden/` | Sentences with the decision expected. |
| `licenses/` | License texts of the third-party lists. |

## Using it

- A match is a signal, not a finding that the law was broken. Read [NOTICE.md](NOTICE.md) first.
- Short or ambiguous terms (`ambiguous: true`) reach `review` at most. Unreviewed terms (`reviewed: false`) sit at severity 2 until a maintainer reviews them.
- Vietnam publishes no official list of banned words. The legal bases name the categories of content the law prohibits; the terms are a technical tool built from the sources listed.

## Changing it

- Add terms to `seed/<language>.internal.json`. CI rebuilds `terms/` from `seed/` and the upstream lists at the revisions pinned in `sources.json` to check every pull request, so a contributor never needs the upstream lists. The maintainer commits `terms/` with each release.
- A new language is a new `seed/<code>.internal.json` (a BCP 47 code), its source in `sources.json` under CC BY 4.0, a golden case for each term and, for a script written without spaces, its code in `normalization.json` › `substringLanguages`.
- Each change of behaviour comes with a golden case and a changeset (see [.changeset/README.md](.changeset/README.md)).
- Every commit is signed off ([DCO](CONTRIBUTING.md#developer-certificate-of-origin)).

Assay prepares these pull requests from its Word sets page: terms found in operation, a change to a term, a new language. It checks each one against the installed pack and its golden cases first, has the other side check it (a person checks what an AI agent made, and an AI agent checks what a person made), and opens the pull request. Nobody merges from Assay.

```sh
npm run check            # format, structure, policy, seeds, exceptions, patterns
npm run fetch-upstream   # the upstream lists at their pinned revisions, into .upstream/
npm run import           # rebuild terms/ from .upstream/ and seed/
npm run format           # write every JSON file as JSON.stringify(value, null, 2)
```

The golden cases run through the VNF Legal matcher when `VNF_LEGAL_DIR` points at one.

## Versions

`pack.json` follows semver: major when a schema or the meaning of a field changes, minor for terms, categories, exceptions, patterns or severities, patch for descriptions and golden cases. A new pack reaches Assay with an Assay release.

## License

The data of this pack is licensed under [CC BY 4.0](LICENSE). The third-party lists in `terms/` keep their own licenses, listed with the changes made in [ATTRIBUTION.md](ATTRIBUTION.md).
