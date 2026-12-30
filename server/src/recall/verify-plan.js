/*
 * VerificationHint and stale-current assessment are adapted from
 * GoodMemory src/verify/policy.ts (MIT, v0.7.5).
 * See THIRD_PARTY_NOTICES.md.
 */
import { sourceAuthorityForMemory } from "./chronicle-evidence.js";
import { isBackgroundEntry } from "./background.js";
import { analyzeTurn } from "./query-focus.js";

export const VERIFY_PLAN_SCHEMA = "verify-authority-v1";

export function resolveVerifyPlan(rawQuery, scored = [], turn = analyzeTurn(rawQuery)) {
  const { requested, external } = turn.verification;
  const historicalLead = requested && !external && scored.some(entry =>
    sourceAuthorityForMemory(entry.memory || entry).temporal_scope === "historical");
  const required = scored.length > 0 && (external || historicalLead);
  return Object.freeze({
    schema_version: VERIFY_PLAN_SCHEMA,
    required,
    current_state_request: requested,
    authority_required: external,
    external_check_required: required,
    reason: external
      ? "external-authoritative-current-state"
      : historicalLead
      ? "historical-evidence-cannot-prove-current-state"
      : "durable-memory-recall",
  });
}

export function applyVerifyAuthority(scored, traceCandidates, plan) {
  if (!plan.required || !plan.authority_required || scored.length < 2) return scored;
  const ranks = scored.map(entry => entry.recallQualified && !isBackgroundEntry(entry)
    ? sourceAuthorityForMemory(entry.memory).rank : 0);
  const highest = Math.max(...ranks);
  if (highest < 2) return scored;
  const selected = scored.filter((_, index) => ranks[index] === highest);
  const selectedIds = new Set(selected.map(({ memory }) => memory.id));
  for (const candidate of traceCandidates) {
    if (candidate.admission === "admit" && !selectedIds.has(candidate.id)) {
      candidate.admission = "suppress";
      candidate.reason = "verification-lower-authority";
    }
  }
  return selected;
}

export function verificationResult(plan, memories) {
  if (!plan.required || !memories.length) return null;
  return Object.freeze({
    ...plan,
    evidence_ids: Object.freeze(memories.map((memory) => memory.id)),
    guidance: "Memory is a lead. Verify present facts against a current source.",
  });
}

export function recallRoute(memories, plan) {
  if (!memories.length) return "NO_RECALL";
  return plan.required ? "VERIFY" : "RECALL";
}
