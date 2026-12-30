import { checkSituation, situationNames, situationText as normalize } from "./situation-guard.js";
import { analyzeRecallQuery } from "./recall/query-focus.js";
import { round } from "./recall/runtime.js";
import { SITUATION_PROJECTION_GENERATION as PROJECTION_GENERATION, WORD_SEGMENTER } from "./recall/constants.js";

const QUERY_ANCHOR_MAX_DOCUMENT_RATIO = 0.2;
const FIELD_WEIGHTS = Object.freeze({ title: 3, body: 1.5, metadata: 2.25, ambient: 2 });
const MEMORY_FIELDS = Object.keys(FIELD_WEIGHTS);
const FIELD_PRIORITY = [...MEMORY_FIELDS].sort((a, b) => FIELD_WEIGHTS[b] - FIELD_WEIGHTS[a]);
const SOURCE_WEIGHTS = Object.freeze({ query: 1, context: 3 });
const RRF_K = 60;
const RRF_WEIGHTS = Object.freeze({ lexical: 1.25, situation: 1 });
const TOKEN_LIMIT = 192;
const MIN_TOKEN_LENGTH = 2;
const MAX_TOKEN_LENGTH = 36;

export function situationProjectionGeneration() {
  return PROJECTION_GENERATION;
}

export function buildMemorySituationProjection(memory) {
  const fields = {
    title: projectText(memory?.title),
    body: projectText(memory?.content),
    metadata: projectText([
      memory?.tags,
      memory?.triggers,
      memory?.tags_json,
      memory?.triggers_json,
    ]),
    ambient: projectText([
      memory?.ambient_triggers,
      memory?.ambient_triggers_json,
    ]),
  };
  return {
    generation: PROJECTION_GENERATION,
    fields,
    tokens: unique(MEMORY_FIELDS.flatMap((field) => fields[field])),
  };
}

export function buildSituationQuery(value) {
  const input = normalizeQueryInput(value);
  const { reason } = checkSituation(input.query, input.entities, value?.turn);
  const queryFocus = value?.queryFocus ?? analyzeRecallQuery(input.query);
  const queryTokens = new Set(projectText(queryFocus.searchText));
  const contextTokens = new Set(projectText(input.context));
  const rare = process.env.MOSS_RARE_CUES !== "off";
  const names = rare ? unique([
    ...input.entities, ...situationNames(value?.envelope?.aliases),
    ...Array.from(input.query.matchAll(/[《「“]([^》」”]{2,36})[》」”]/gu), match => match[1]),
  ]) : input.entities;
  const anchors = names.map(projectText).filter(group => group.length);
  const tokenWeights = new Map();
  // Insertion order determines which terms survive the token limit.
  if (rare) for (const group of anchors.slice(0, 3)) addWeightedTokens(tokenWeights, group, SOURCE_WEIGHTS.query);
  addWeightedTokens(tokenWeights, queryTokens, SOURCE_WEIGHTS.query);
  addWeightedTokens(tokenWeights, contextTokens, SOURCE_WEIGHTS.context);
  for (const group of anchors) addWeightedTokens(tokenWeights, group, SOURCE_WEIGHTS.query);
  const tokens = [...tokenWeights.keys()].slice(0, TOKEN_LIMIT);
  return {
    generation: PROJECTION_GENERATION,
    tokens, tokenWeights, anchors, queryTokens, contextTokens,
    queryFocus,
    blocked: Boolean(reason),
    reason: reason || (tokens.length ? null : "no-situation-signal"),
  };
}

export function buildSituationMatch(value, { ignoreSemanticGuard = false } = {}) {
  const query = buildSituationQuery(value);
  return {
    ...query,
    expression: query.blocked && !ignoreSemanticGuard
      ? ""
      : query.tokens.map((token) => `"${escapeFtsToken(token)}"`).join(" OR "),
  };
}

export function scoreSituationCandidates(query, rows) {
  const terms = new Map(query.tokens.map(token => [token, { frequency: 0, structured: 0 }]));
  const documents = rows.map(row => {
    const hits = new Map();
    // Body has the lowest weight. A word also found in metadata keeps its structured match.
    for (const field of FIELD_PRIORITY) {
      for (const token of String(row?.[field] || "").split(/\s+/)) {
        const term = terms.get(token);
        if (!term || hits.has(token)) continue;
        hits.set(token, field);
        term.frequency++;
        if (field !== "body") term.structured++;
      }
    }
    return hits;
  });
  const corpusSize = Math.max(1, rows.length);
  const maxFrequency = Math.max(1, Math.ceil(corpusSize * QUERY_ANCHOR_MAX_DOCUMENT_RATIO));
  let totalWeight = 0;
  for (const [token, term] of terms) {
    const idf = Math.log((corpusSize + 1) / (term.frequency + 1)) + 1;
    term.weight = (query.tokenWeights.get(token) || SOURCE_WEIGHTS.query) * idf;
    totalWeight += term.weight;
  }
  const selected = rareAnchors(query, terms, maxFrequency);
  const scored = rows.map((row, index) => {
    const lexicalPosition = index + 1;
    const hits = documents[index];
    const matched = [];
    let overlapScore = 0;
    let matchedWeight = 0;
    let queryMatches = 0;
    let contextMatches = 0;
    let structuredQueryMatches = 0;
    let selectiveQueryAnchorMatches = 0;
    let bestQueryAnchorSelectivity = 0;
    for (const token of query.tokens) {
      const field = hits.get(token);
      if (!field) continue;
      const { weight, structured } = terms.get(token);
      matched.push(token);
      matchedWeight += weight;
      overlapScore += weight * FIELD_WEIGHTS[field];
      if (query.contextTokens.has(token)) contextMatches++;
      if (!query.queryTokens.has(token)) continue;
      queryMatches++;
      if (field === "body") continue;
      structuredQueryMatches++;
      bestQueryAnchorSelectivity = Math.max(bestQueryAnchorSelectivity, 1 - structured / corpusSize);
      if (structured <= maxFrequency) selectiveQueryAnchorMatches++;
    }
    if (matched.some(token => selected.has(token))) overlapScore *= 1.12;
    const coverage = totalWeight ? matchedWeight / totalWeight : 0;
    const contextual = query.contextTokens.size > 0;
    const overlapQualified = contextual
      ? contextMatches >= 2 && coverage >= 0.16 && overlapScore >= 8
      : matched.length >= 2 && coverage >= 0.24 && overlapScore >= 5;
    // FTS5 already rewards short, specific records that cover less of a long query.
    const lexicalQualified = lexicalPosition <= 3
      && (queryMatches >= 2 || contextMatches >= 2)
      && overlapScore >= 5;
    return {
      id: row.memory_id,
      lexical_rank: Number(row.lexical_rank),
      lexical_position: lexicalPosition,
      matched,
      overlap_count: matched.length,
      overlap_score: round(overlapScore),
      coverage: round(coverage),
      query_match_count: queryMatches,
      context_match_count: contextMatches,
      structured_query_match_count: structuredQueryMatches,
      selective_query_anchor_count: selectiveQueryAnchorMatches,
      query_anchor_selectivity: round(bestQueryAnchorSelectivity),
      query_anchor_qualified: selectiveQueryAnchorMatches > 0,
      overlap_qualified: overlapQualified,
      lexical_qualified: lexicalQualified,
      qualified: overlapQualified || lexicalQualified,
    };
  });

  const overlapPosition = new Map([...scored]
    .sort(compareSituationOverlap)
    .map((item, index) => [item.id, index + 1]));

  return scored.map((item) => {
    const situationPosition = overlapPosition.get(item.id) || scored.length;
    const hybridScore = (
      RRF_WEIGHTS.lexical / (RRF_K + item.lexical_position)
      + RRF_WEIGHTS.situation / (RRF_K + situationPosition)
    );
    return {
      ...item,
      overlap_position: situationPosition,
      hybrid_score: round(hybridScore * 100000),
    };
  });
}

export function compareSituationCandidates(a, b) {
  return b.hybrid_score - a.hybrid_score
    || b.overlap_score - a.overlap_score
    || b.coverage - a.coverage
    || a.lexical_position - b.lexical_position
    || String(a.id).localeCompare(String(b.id));
}

export function projectionColumns(projection) {
  return MEMORY_FIELDS.map((field) => projection.fields[field].join(" "));
}

function rareAnchors(query, terms, maxFrequency) {
  if (process.env.MOSS_RARE_CUES === "off") return new Set();
  const frequency = token => terms.get(token)?.frequency || 0;
  const rarest = list => list.filter(t => frequency(t) > 0 && frequency(t) <= maxFrequency)
    .sort((a, b) => frequency(a) - frequency(b) || b.length - a.length);
  const names = query.anchors ?? [];
  const named = new Set(names.flat());
  const other = [...query.queryTokens].filter(t => t.length === 2 && terms.get(t)?.structured && !named.has(t));
  const primary = names.map(group => rarest(group)[0]).filter(Boolean);
  return new Set(unique([...primary, ...rarest(other)]).slice(0, 3));
}

function compareSituationOverlap(a, b) {
  return b.overlap_score - a.overlap_score
    || b.coverage - a.coverage
    || b.context_match_count - a.context_match_count
    || b.overlap_count - a.overlap_count
    || a.lexical_position - b.lexical_position
    || String(a.id).localeCompare(String(b.id));
}

function addWeightedTokens(target, tokens, weight) {
  for (const token of tokens) target.set(token, Math.max(target.get(token) || 0, weight));
}

function projectText(value) {
  const normalized = normalize(flattenText(value));
  if (!normalized) return [];
  const output = new Set();
  for (const item of WORD_SEGMENTER.segment(normalized)) {
    if (!item.isWordLike) continue;
    const token = canonicalToken(item.segment);
    if (!token) continue;
    output.add(token);
    if (/^[\p{Script=Han}]+$/u.test(token) && token.length >= 4) {
      for (let i = 0; i + 1 < token.length; i++) output.add(token.slice(i, i + 2));
    }
    if (output.size >= TOKEN_LIMIT) break;
  }
  return [...output].slice(0, TOKEN_LIMIT);
}

function canonicalToken(value) {
  const token = normalize(value).replace(/[^a-z0-9_\-\p{Script=Han}]+/giu, "");
  if (token.length < MIN_TOKEN_LENGTH || token.length > MAX_TOKEN_LENGTH) return "";
  if (/^\d+$/.test(token)) return "";
  return token;
}

function normalizeQueryInput(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return {
      query: String(value.query || ""),
      context: flattenText(value.context || value.evidence || []),
      entities: situationNames(value.envelope?.entities),
    };
  }
  const values = Array.isArray(value) ? value : [value];
  return { query: String(values[0] || ""), context: flattenText(values.slice(1)), entities: [] };
}

function escapeFtsToken(value) {
  return String(value).replace(/"/g, '""');
}

function flattenText(values) {
  const output = [];
  for (const value of Array.isArray(values) ? values : [values]) {
    if (Array.isArray(value)) output.push(flattenText(value));
    else if (value !== null && value !== undefined) output.push(String(value));
  }
  return output.join(" ");
}

function unique(values) {
  return [...new Set(values)];
}
