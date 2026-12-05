// The VNF Legal & Compliance pack: banned words, content categories, legal bases and media rules, at the root of
// this repository.
//
//   node scripts/pack.mjs fetch-upstream <dir>  # clone the upstream lists at the revisions pinned in sources.json
//   node scripts/pack.mjs import <dir>          # rebuild terms/ from those clones and seed/
//   node scripts/pack.mjs check                 # validate the pack; exit 1 on problems
//   node scripts/pack.mjs format                # write every JSON file as JSON.stringify(value, null, 2)
//
// <dir> holds clones named ldnoobw/, dsojevic/ and gpw/. terms/ is generated: edit seed/, never terms/. CI fetches,
// imports and checks every pull request; the maintainer commits terms/ at release. The golden cases run through the
// VNF Legal matcher when VNF_LEGAL_DIR points at one; Assay runs them on every contribution before it is sent.

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const pack = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (file) => JSON.parse(readFileSync(path.join(pack, file), "utf8"));
const NON_LANGUAGE_FILES = new Set(["LICENSE", "README.md", "USERS.md"]);
const DSOJEVIC_TAGS = {
  sexual: "sexual",
  shock: "shock",
  racial: "hate-discrimination",
  lgbtq: "hate-discrimination",
  religious: "hate-discrimination",
  general: "profanity",
};
// the folder each pinned upstream list is cloned into
const UPSTREAM = { ldnoobw: "ldnoobw", dsojevic: "dsojevic", "google-profanity-words": "gpw" };

function readLines(file) {
  return readFileSync(file, "utf8")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function matchModeFor(language) {
  const { substringLanguages } = readJson("normalization.json");
  return substringLanguages.includes(language.split("-")[0]) ? "substring" : "word";
}

function addTerm(store, language, entry) {
  const term = entry.term.normalize("NFC").toLowerCase();
  const terms = store.get(language) ?? new Map();
  store.set(language, terms);
  const existing = terms.get(term);
  if (existing) {
    if (!existing.sources.includes(entry.source)) existing.sources.push(entry.source);
    existing.severity = Math.max(existing.severity, entry.severity);
    if (existing.category === "profanity" && entry.category !== "profanity") {
      existing.category = entry.category;
    }
    return;
  }
  terms.set(term, {
    term,
    category: entry.category,
    severity: entry.severity,
    sources: [entry.source],
    ...(entry.ambiguous ? { ambiguous: true } : {}),
    ...(entry.reviewed === false ? { reviewed: false } : {}),
  });
}

function importLdnoobw(store, dir) {
  for (const file of readdirSync(dir)) {
    if (NON_LANGUAGE_FILES.has(file) || file.startsWith(".")) continue;
    for (const term of readLines(path.join(dir, file))) {
      addTerm(store, file, { term, category: "profanity", severity: 2, source: "ldnoobw" });
    }
  }
}

// dsojevic tags religious names and exclamations (jesus, christ, hell, damn) "religious" at severity 1-2. They are
// not prohibited content, so only religious entries from severity 3 (slurs such as raghead) are imported.
const DSOJEVIC_RELIGIOUS_MIN_SEVERITY = 3;

function importDsojevic(store, dir) {
  for (const item of JSON.parse(readFileSync(path.join(dir, "en.json"), "utf8"))) {
    const religious = item.tags.includes("religious");
    if (religious && item.severity < DSOJEVIC_RELIGIOUS_MIN_SEVERITY) continue;
    const tag = item.tags.find((candidate) => DSOJEVIC_TAGS[candidate]) ?? "general";
    for (const term of item.match.split("|")) {
      // In dsojevic, `*` means the previous character appears one or more times (fu*c*k matches fuuuck).
      // Matching collapses repeats, so the base word is imported.
      addTerm(store, "en", {
        term: term.replace(/\*/gu, ""),
        category: DSOJEVIC_TAGS[tag],
        severity: Math.min(4, Math.max(1, item.severity)),
        source: "dsojevic",
      });
    }
  }
}

function importGoogleProfanityWords(store, dir) {
  const dataDir = path.join(dir, "data");
  for (const file of readdirSync(dataDir).filter((name) => name.endsWith(".txt"))) {
    for (const term of readLines(path.join(dataDir, file))) {
      // A `*` here is a wildcard (masterbat*), which a word list cannot express.
      if (term.includes("*")) continue;
      addTerm(store, file.replace(/\.txt$/u, ""), {
        term,
        category: "profanity",
        severity: 2,
        source: "google-profanity-words",
      });
    }
  }
}

const seedFiles = () =>
  readdirSync(path.join(pack, "seed"))
    .filter((name) => name.endsWith(".internal.json"))
    .sort();

// Every seed/<language>.internal.json. A group with "reviewed": false holds terms no reviewer has confirmed yet; its
// terms carry "reviewed": false.
function importSeed(store) {
  for (const file of seedFiles()) {
    const seed = readJson(path.join("seed", file));
    const ambiguous = new Set(seed.ambiguous ?? []);
    for (const group of seed.groups) {
      for (const term of group.terms) {
        addTerm(store, seed.language, {
          term,
          category: group.category,
          severity: ambiguous.has(term) ? Math.min(group.severity, 2) : group.severity,
          source: seed.source,
          ambiguous: ambiguous.has(term),
          reviewed: group.reviewed,
        });
      }
    }
  }
}

// Upstream entries that are ordinary words in their language (какая разница is "what difference does it make", ho
// is a Vietnamese name and word), listed in sources.json under excludeUpstream. Runs before the seed import, so a
// seed can still add one of them on purpose.
function dropExcluded(store) {
  const excluded = readJson("sources.json").excludeUpstream ?? {};
  for (const [language, terms] of Object.entries(excluded)) {
    for (const term of terms) store.get(language)?.delete(term);
  }
}

// A single ideogram (for example 日 or 干) is an ordinary word in its own right, so the policy drops one-character
// terms in languages written without spaces.
function keepTerm(language, term) {
  const { minTermChars } = readJson("policy.json").matching;
  const minimum = minTermChars[language.split("-")[0]] ?? 1;
  return [...term].length >= minimum;
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

function writeTerms(store) {
  const index = [];
  for (const [language, terms] of [...store.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const all = [...terms.values()].sort((a, b) => a.term.localeCompare(b.term));
    const list = all.filter((entry) => keepTerm(language, entry.term));
    const document = { schemaVersion: 1, language, matchMode: matchModeFor(language), terms: list };
    writeFileSync(path.join(pack, "terms", `${language}.json`), json(document));
    index.push({
      language,
      file: `terms/${language}.json`,
      count: list.length,
      dropped: all.length - list.length,
    });
  }
  const total = index.reduce((sum, item) => sum + item.count, 0);
  writeFileSync(
    path.join(pack, "terms", "index.json"),
    json({ schemaVersion: 1, total, languages: index }),
  );
  return { languages: index.length, total };
}

function runImport(upstream) {
  const store = new Map();
  importLdnoobw(store, path.join(upstream, "ldnoobw"));
  importDsojevic(store, path.join(upstream, "dsojevic"));
  importGoogleProfanityWords(store, path.join(upstream, "gpw"));
  dropExcluded(store);
  importSeed(store);
  for (const [id, folder] of Object.entries(UPSTREAM)) {
    const source = readJson("sources.json").sources.find((s) => s.id === id);
    copyFileSync(path.join(upstream, folder, "LICENSE"), path.join(pack, source.licenseFile));
  }
  const summary = writeTerms(store);
  console.log(`pack: ${summary.total} terms in ${summary.languages} languages`);
}

// the upstream lists at the revisions sources.json pins, one shallow fetch each
function runFetch(dir) {
  mkdirSync(dir, { recursive: true });
  for (const [id, folder] of Object.entries(UPSTREAM)) {
    const source = readJson("sources.json").sources.find((s) => s.id === id);
    if (!source?.revision) throw new Error(`sources.json: ${id} has no pinned revision`);
    const into = path.join(dir, folder);
    const git = (...args) => {
      const r = spawnSync("git", args, { stdio: "inherit" });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed`);
    };
    git("init", "-q", into);
    git("-C", into, "fetch", "-q", "--depth", "1", `${source.url}.git`, source.revision);
    git("-C", into, "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD");
    console.log(`pack: ${id} at ${source.revision.slice(0, 12)}`);
  }
}

function checkTermsFile(item, known, problems) {
  const file = path.join(pack, item.file);
  if (!existsSync(file)) return problems.push(`${item.file}: missing`);
  const document = JSON.parse(readFileSync(file, "utf8"));
  if (document.terms.length !== item.count) problems.push(`${item.file}: count drift`);
  for (const term of document.terms) {
    if (!known.categories.has(term.category))
      problems.push(`${item.file}: ${term.category} unknown`);
    if (!(term.severity >= 1 && term.severity <= 4)) problems.push(`${item.file}: bad severity`);
    if (term.term.includes("*")) problems.push(`${item.file}: "${term.term}" contains a pattern *`);
    for (const source of term.sources) {
      if (!known.sources.has(source)) problems.push(`${item.file}: source ${source} unknown`);
    }
  }
}

// the sources a seed file of this repository holds (VNF's own lists and contributed languages)
const seedSources = () =>
  new Set(
    readJson("sources.json")
      .sources.filter((s) => `${s.url}`.startsWith("seed/"))
      .map((s) => s.id),
  );

// An excludeUpstream entry must stay out of the terms after an import, unless a seed adds it on purpose.
function checkExcluded(problems) {
  const seeds = seedSources();
  for (const [language, terms] of Object.entries(readJson("sources.json").excludeUpstream ?? {})) {
    const file = path.join(pack, "terms", `${language}.json`);
    if (!existsSync(file)) continue;
    const present = new Set(
      JSON.parse(readFileSync(file, "utf8"))
        .terms.filter((entry) => !entry.sources.some((source) => seeds.has(source)))
        .map((entry) => entry.term),
    );
    for (const term of terms) {
      if (present.has(term))
        problems.push(`sources: excluded ${language} "${term}" is in the terms`);
    }
  }
}

// Each seed names its language in its file name and a source that points back at it with a license; groups use known
// categories, an unreviewed group stays at severity 2 or below, and an ambiguous term is a term of the seed.
function checkSeeds(known, problems) {
  const sources = readJson("sources.json").sources;
  for (const file of seedFiles()) {
    const label = `seed/${file}`;
    const seed = readJson(path.join("seed", file));
    if (`${seed.language}.internal.json` !== file)
      problems.push(`${label}: language ${seed.language} does not match the file name`);
    const source = sources.find((s) => s.id === seed.source);
    if (!source) problems.push(`${label}: source ${seed.source} unknown`);
    else if (source.url !== label) problems.push(`${label}: source ${seed.source} points at ${source.url}`);
    else if (!source.license) problems.push(`${label}: source ${seed.source} has no license`);
    const all = new Set();
    for (const [i, group] of (seed.groups ?? []).entries()) {
      const at = `${label}: group ${i + 1}`;
      if (!known.categories.has(group.category)) problems.push(`${at}: ${group.category} unknown`);
      if (!(group.severity >= 1 && group.severity <= 4)) problems.push(`${at}: bad severity`);
      if (group.reviewed === false && group.severity > 2)
        problems.push(`${at}: an unreviewed group stays at severity 2 or below`);
      const terms = Array.isArray(group.terms) ? group.terms : [];
      if (!terms.length) problems.push(`${at}: no terms`);
      for (const term of terms) {
        if (typeof term !== "string" || [...term.trim()].length < 2)
          problems.push(`${at}: "${term}" is not a term of two characters or more`);
        else all.add(term);
      }
    }
    for (const term of seed.ambiguous ?? []) {
      if (!all.has(term)) problems.push(`${label}: ambiguous "${term}" is not a term of the seed`);
    }
  }
}

// Seed terms missing from terms/: an import has not run since the seed changed. CI imports before it checks.
function warnStaleTerms() {
  const stale = [];
  for (const file of seedFiles()) {
    const seed = readJson(path.join("seed", file));
    const terms = path.join(pack, "terms", `${seed.language}.json`);
    const have = existsSync(terms)
      ? new Set(JSON.parse(readFileSync(terms, "utf8")).terms.map((entry) => entry.term))
      : new Set();
    const missing = seed.groups
      .flatMap((g) => g.terms)
      .filter((t) => !have.has(t.normalize("NFC").toLowerCase()));
    if (missing.length) stale.push(`${seed.language} (${missing.length})`);
  }
  if (stale.length)
    console.warn(
      `pack: terms/ is behind seed/ for ${stale.join(", ")}; CI rebuilds it to check, and it is committed at release (or run fetch-upstream and import)`,
    );
}

const ACTIONS = ["allow", "mask", "review", "block"];

function checkPolicy(known, problems) {
  const policy = readJson("policy.json");
  const actionFields = [
    policy.matching.ambiguousMaxAction,
    policy.matching.unaccentedFallbackMaxAction,
    policy.matching.teencodeMaxAction,
    policy.media.unknownSignalAction,
    policy.legalGrounds.unverifiedMaxAction,
    ...Object.values(policy.categoryMaxAction),
    ...Object.values(policy.surfaces).flatMap((surface) => [surface.failAction]),
  ];
  for (const action of actionFields) {
    if (!ACTIONS.includes(action)) problems.push(`policy: action ${action} unknown`);
  }
  for (const category of Object.keys(policy.categoryMaxAction)) {
    if (!known.categories.has(category)) problems.push(`policy: category ${category} unknown`);
  }
  for (const [name, surface] of Object.entries(policy.surfaces)) {
    for (const action of ACTIONS) {
      if (!surface.outcomes?.[action])
        problems.push(`policy: surface ${name} has no ${action} outcome`);
    }
    for (const category of surface.excludeCategories ?? []) {
      if (!known.categories.has(category))
        problems.push(`policy: surface ${name} category ${category} unknown`);
    }
    for (const [category, action] of Object.entries(surface.categoryAction ?? {})) {
      if (!known.categories.has(category))
        problems.push(`policy: surface ${name} categoryAction ${category} unknown`);
      if (!ACTIONS.includes(action))
        problems.push(`policy: surface ${name} categoryAction ${category} action ${action} unknown`);
    }
  }
  if (!["subset", "any"].includes(policy.matching.accentVariant))
    problems.push(`policy: matching.accentVariant ${policy.matching.accentVariant} unknown`);
  checkScriptDetection(policy, problems);
  checkOverlapTerms(policy, problems);
  return policy;
}

// An overlapTerms entry must be a term of its language, so a term dropped or renamed by an import does not leave a
// stale entry that silently does nothing.
function checkOverlapTerms(policy, problems) {
  for (const [language, config] of Object.entries(policy.languages.context ?? {})) {
    if (!Array.isArray(config?.overlapTerms)) continue;
    const file = path.join(pack, "terms", `${language}.json`);
    const terms = existsSync(file)
      ? new Set(JSON.parse(readFileSync(file, "utf8")).terms.map((entry) => entry.term))
      : new Set();
    for (const term of config.overlapTerms) {
      if (!terms.has(term)) problems.push(`policy: ${language} overlapTerms "${term}" not a term`);
    }
  }
}

// A detected script is only useful when its languages have native-script terms.
function checkScriptDetection(policy, problems) {
  const index = readJson(path.join("terms", "index.json")).languages;
  for (const [script, languages] of Object.entries(policy.languages.scriptDetection)) {
    const pattern = new RegExp(`\\p{Script=${script}}`, "u");
    const native = languages.some((language) => {
      const item = index.find((entry) => entry.language === language);
      return item && readJson(item.file).terms.some((term) => pattern.test(term.term));
    });
    if (!native) problems.push(`policy: script ${script} has no native-script terms in ${languages}`);
  }
}

function plainWords(text) {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/giu, "d")
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean);
}

// Tone placement pairs swap a mark between two letters, so they keep length. Confusables map one character to one
// ASCII letter; VIQR marks are combining.
function checkNormalization(problems) {
  const normalization = readJson("normalization.json");
  for (const [from, to] of Object.entries(normalization.confusables ?? {})) {
    if ([...from].length !== 1 || !/^[a-z]$/u.test(to) || /\p{Script=Latin}/u.test(from))
      problems.push(`normalization: confusable ${from} -> ${to} invalid`);
  }
  const viqr = normalization.viqr;
  const marks = viqr
    ? [...Object.values(viqr.tones), ...Object.values(viqr.modifiers).map((rule) => rule.mark)]
    : [];
  for (const mark of marks) {
    if (!/^\p{M}$/u.test(mark)) problems.push(`normalization: viqr mark ${mark} not combining`);
  }
  const table = normalization.vietnameseTonePlacement ?? {};
  for (const [from, to] of Object.entries(table)) {
    const nfc = from === from.normalize("NFC") && to === to.normalize("NFC");
    if (!nfc || from.length !== to.length || plainWords(from)[0] !== plainWords(to)[0])
      problems.push(`normalization: tone placement ${from} -> ${to} invalid`);
  }
}

// Each exception names an existing term, and each phrase contains that term (compared without diacritics) within
// maxNgram words.
function checkExceptions(policy, problems) {
  const terms = new Map(
    readJson(path.join("terms", "index.json")).languages.map((item) => [
      item.language,
      new Set(readJson(item.file).terms.map((entry) => entry.term)),
    ]),
  );
  for (const item of readJson("exceptions.json").exceptions) {
    const label = `exceptions: ${item.language} "${item.term}"`;
    if (!terms.get(item.language)?.has(item.term)) problems.push(`${label}: term not in the pack`);
    if (!Array.isArray(item.phrases) || item.phrases.length === 0)
      problems.push(`${label}: no phrases`);
    for (const surface of item.surfaces ?? []) {
      if (!policy.surfaces[surface]) problems.push(`${label}: surface ${surface} unknown`);
    }
    const term = plainWords(item.term).join(" ");
    for (const phrase of item.phrases ?? []) {
      const words = plainWords(phrase);
      if (!` ${words.join(" ")} `.includes(` ${term} `))
        problems.push(`${label}: phrase "${phrase}" does not contain the term`);
      if (words.length > policy.matching.maxNgram)
        problems.push(`${label}: phrase "${phrase}" exceeds maxNgram`);
    }
  }
}

function checkGoldenShape(policy, problems) {
  const dir = path.join(pack, "golden");
  if (!existsSync(dir)) return problems.push("golden: directory missing");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json"))) {
    for (const item of readJson(path.join("golden", file)).cases) {
      const label = `golden/${file}: "${item.text}"`;
      if (typeof item.text !== "string" || !item.text) problems.push(`${label}: text missing`);
      if (!ACTIONS.includes(item.expect?.decision)) problems.push(`${label}: decision unknown`);
      const surface = policy.surfaces[item.surface ?? "default"];
      if (!surface) problems.push(`${label}: surface unknown`);
      else if (
        item.expect?.publish !== undefined &&
        !Object.values(surface.outcomes).includes(item.expect.publish) &&
        item.expect.publish !== surface.ambiguousReviewOutcome
      ) {
        problems.push(`${label}: publish ${item.expect.publish} unknown`);
      }
    }
  }
}

// The golden cases through the VNF Legal matcher, when VNF_LEGAL_DIR points at one.
async function runGolden(problems) {
  const legalDir = process.env.VNF_LEGAL_DIR;
  if (!legalDir || !existsSync(path.join(legalDir, "src", "golden.mjs"))) {
    console.warn("pack: golden cases not run here (set VNF_LEGAL_DIR to a VNF Legal matcher)");
    return;
  }
  const load = (file) => import(pathToFileURL(path.join(legalDir, "src", file)).href);
  const [{ build }, { openLegalDb }, golden] = await Promise.all([
    load("build.mjs"),
    load("legal-db.mjs"),
    load("golden.mjs"),
  ]);
  const dir = mkdtempSync(path.join(tmpdir(), "vnf-legal-golden-"));
  try {
    const dbFile = path.join(dir, "legal.sqlite");
    build({ packDir: pack, dbFile, provenance: { commit: "pack-check", dirty: "false" } });
    const cases = golden.loadGolden(pack);
    const failures = golden.runGolden(openLegalDb(dbFile), cases);
    for (const failure of failures) problems.push(`golden: ${JSON.stringify(failure)}`);
    console.log(`pack: golden cases ${cases.length - failures.length}/${cases.length} passed`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const KINDS = ["prohibition", "obligation", "sanction"];
const STATUSES = ["in-force", "partially-repealed", "repealed"];

// kind and status drive the legal-basis label of a decision, so they must be valid; supersedes/supersededBy must
// name bases of the file. Returns the ids that categories and media rules may use (not repealed).
function checkLegalBases(problems) {
  const file = readJson("legal-bases.json");
  const all = new Map(file.legalBases.map((basis) => [basis.id, basis]));
  for (const basis of file.legalBases) {
    const label = `legal basis ${basis.id}`;
    if (!KINDS.includes(basis.kind)) problems.push(`${label}: kind ${basis.kind} unknown`);
    if (!STATUSES.includes(basis.status)) problems.push(`${label}: status ${basis.status} unknown`);
    if (typeof basis.verified !== "boolean") problems.push(`${label}: verified not boolean`);
    for (const id of [...(basis.supersedes ?? []), ...(basis.supersededBy ?? [])]) {
      if (!all.has(id)) problems.push(`${label}: superseding basis ${id} unknown`);
    }
    if (basis.status === "repealed" && !(basis.supersededBy ?? []).length)
      problems.push(`${label}: repealed without supersededBy`);
  }
  for (const reference of file.references ?? []) {
    if (all.has(reference.id)) problems.push(`reference ${reference.id}: also a legal basis`);
  }
  return {
    known: new Set(all.keys()),
    usable: new Set([...all.values()].filter((b) => b.status !== "repealed").map((b) => b.id)),
  };
}

// A pattern names a language of the pack and a known category, has at least two non-empty slots and a window that
// can hold one phrase of every slot.
function checkPatterns(known, problems) {
  if (!existsSync(path.join(pack, "patterns.json"))) return;
  const languages = new Set(
    readJson(path.join("terms", "index.json")).languages.map((item) => item.language),
  );
  const ids = new Set();
  for (const pattern of readJson("patterns.json").patterns) {
    const label = `pattern ${pattern.id}`;
    if (ids.has(pattern.id)) problems.push(`${label}: duplicate id`);
    ids.add(pattern.id);
    if (!languages.has(pattern.language)) problems.push(`${label}: language unknown`);
    if (!known.categories.has(pattern.category)) problems.push(`${label}: category unknown`);
    if (!(pattern.severity >= 1 && pattern.severity <= 4)) problems.push(`${label}: bad severity`);
    const slots = Array.isArray(pattern.slots) ? pattern.slots : [];
    if (slots.length < 2 || slots.some((slot) => !Array.isArray(slot) || slot.length === 0))
      problems.push(`${label}: needs at least two non-empty slots`);
    const shortest = slots.reduce(
      (sum, slot) => sum + Math.min(...slot.map((phrase) => plainWords(phrase).length)),
      0,
    );
    if (!(pattern.window >= 2 && pattern.window <= 12) || shortest > pattern.window)
      problems.push(`${label}: window ${pattern.window} invalid`);
  }
}

// pack.json names the pack and dates its release, so consumers can show the version they run and report a pack
// older than their freshness limit.
function checkPackInfo(problems) {
  if (!existsSync(path.join(pack, "pack.json"))) {
    problems.push("pack.json missing");
    return;
  }
  const info = readJson("pack.json");
  if (info.schemaVersion !== 1) problems.push("pack.json: schemaVersion must be 1");
  if (info.name !== "vnf-legal-compliance")
    problems.push("pack.json: name must be vnf-legal-compliance");
  if (!/^\d+\.\d+\.\d+$/.test(info.version ?? "")) problems.push("pack.json: version is not x.y.z");
  const released = /^\d{4}-\d{2}-\d{2}$/.test(info.released ?? "")
    ? Date.parse(`${info.released}T00:00:00Z`)
    : NaN;
  if (Number.isNaN(released)) problems.push("pack.json: released is not a YYYY-MM-DD date");
  else if (released > Date.now()) problems.push("pack.json: released is in the future");
}

// every JSON file of the repository, so a change touches only the lines it changes
const jsonFiles = (dir = pack, prefix = "") =>
  readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".") || entry.name === "node_modules") return [];
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return jsonFiles(dir, rel);
    return entry.name.endsWith(".json") ? [rel] : [];
  });

function checkFormat(problems) {
  for (const file of jsonFiles()) {
    const text = readFileSync(path.join(pack, file), "utf8");
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      problems.push(`${file}: not JSON (${error.message})`);
      continue;
    }
    if (text !== json(value)) problems.push(`${file}: not formatted (run npm run format)`);
  }
}

function runFormat() {
  for (const file of jsonFiles()) {
    const text = readFileSync(path.join(pack, file), "utf8");
    const out = json(JSON.parse(text));
    if (text !== out) {
      writeFileSync(path.join(pack, file), out);
      console.log(`pack: formatted ${file}`);
    }
  }
}

async function runCheck() {
  const problems = [];
  checkFormat(problems);
  if (problems.length) {
    for (const problem of problems) console.error(`pack: ${problem}`);
    process.exit(1);
  }
  checkPackInfo(problems);
  const { known: legal, usable } = checkLegalBases(problems);
  const categories = readJson("categories.json").categories;
  const sources = readJson("sources.json").sources;
  const known = {
    categories: new Set(categories.map((c) => c.id)),
    sources: new Set(sources.map((s) => s.id)),
  };
  for (const category of categories) {
    for (const basis of category.legalBases) {
      if (!legal.has(basis)) problems.push(`category ${category.id}: legal basis ${basis} unknown`);
      else if (!usable.has(basis))
        problems.push(`category ${category.id}: legal basis ${basis} is repealed`);
    }
  }
  for (const source of sources) {
    if (source.licenseFile && !existsSync(path.join(pack, source.licenseFile))) {
      problems.push(`source ${source.id}: license file missing`);
    }
  }
  for (const rule of readJson("media-rules.json").rules) {
    if (!known.categories.has(rule.category)) problems.push(`media rule ${rule.id}: category unknown`);
    for (const basis of rule.legalBases) {
      if (!legal.has(basis)) problems.push(`media rule ${rule.id}: legal basis ${basis} unknown`);
      else if (!usable.has(basis))
        problems.push(`media rule ${rule.id}: legal basis ${basis} is repealed`);
    }
  }
  for (const item of readJson(path.join("terms", "index.json")).languages)
    checkTermsFile(item, known, problems);
  checkSeeds(known, problems);
  checkExcluded(problems);
  const policy = checkPolicy(known, problems);
  checkNormalization(problems);
  checkExceptions(policy, problems);
  checkPatterns(known, problems);
  checkGoldenShape(policy, problems);
  warnStaleTerms();
  if (problems.length === 0) await runGolden(problems);
  for (const problem of problems) console.error(`pack: ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log("pack: consistent");
}

const [command, argument] = process.argv.slice(2);
if (command === "fetch-upstream" && argument) runFetch(path.resolve(argument));
else if (command === "import" && argument) runImport(path.resolve(argument));
else if (command === "check") await runCheck();
else if (command === "format") runFormat();
else {
  console.error("usage: pack.mjs fetch-upstream <dir> | import <dir> | check | format");
  process.exit(2);
}
