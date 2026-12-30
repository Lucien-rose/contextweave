import { analyzeTurn } from "./recall/query-focus.js";
import { normalize } from "./recall/runtime.js";

const PARTICIPANTS = new Set(["我", "自己", "恋人", "伴侣", "爱人", "我们", "彼此"]);

export function situationText(value) {
  return normalize(String(value || "").normalize("NFKC"));
}

export function situationNames(values) {
  return Array.isArray(values) ? [...new Set(values.map(situationText).filter(Boolean))].slice(0, 12) : [];
}

export function evaluateSituationGuard(value = {}) {
  return checkSituation(value.query, situationNames(value.entities));
}

export function checkSituation(raw, entities, turn = analyzeTurn(raw)) {
  const query = situationText(raw);
  if (!turn.shared && entities.some(name => !PARTICIPANTS.has(name) && query.startsWith(name))) {
    return { blocked: true, reason: "explicit-third-party-subject", authority: "raw-query+declared-entities" };
  }
  const reason = turn.technical ? "technical-or-meta-intent" : turn.task ? "non-relational-task" : null;
  return { blocked: Boolean(reason), reason, authority: reason ? "raw-query" : null };
}
