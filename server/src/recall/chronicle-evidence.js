import { indirectOrigin } from "../memory-evidence.js";
import { sourceRole } from "../memory-record.js";

export const CHRONICLE_EVIDENCE_SCHEMA = "chronicle-evidence-v1";

export function sourceAuthorityForMemory(memory) {
  const role = sourceRole(memory);
  const complete = [memory.source_file, memory.source_section, memory.source_hash].every(v => typeof v === "string" && v.trim());
  const historical = role === "historical" || memory.status === "superseded";
  const derived = indirectOrigin(memory);
  const authoritative = complete && !derived && !historical && role === "authoritative";
  return Object.freeze({
    rank: authoritative ? 3 : complete && !derived ? 2 : 0,
    level: authoritative ? "authoritative" : complete ? "provenance-complete" : "unverified",
    reason: authoritative ? "verified-source-identity" : complete ? "complete-source-identity" : "missing-source-identity",
    integrity: complete ? "complete" : "incomplete",
    temporal_scope: historical ? "historical" : "current-or-unspecified",
  });
}

export function chronicleEvidenceForMemory(memory) {
  const source = compact({
    file: memory.source_file,
    section: memory.source_section,
    external_id: memory.external_id,
    source_hash: memory.source_hash,
  });
  return Object.freeze({
    schema_version: CHRONICLE_EVIDENCE_SCHEMA,
    memory_id: memory.id,
    state: memory.status,
    family_key: memory.family_key,
    supersedes_id: memory.supersedes_id || null,
    sources: Object.freeze(Object.keys(source).length ? [Object.freeze(source)] : []),
  });
}

export function chronicleEvidenceTrace(memory) {
  const evidence = chronicleEvidenceForMemory(memory);
  const authority = sourceAuthorityForMemory(memory);
  return {
    chronicle_evidence_available: evidence.sources.length > 0,
    chronicle_evidence_ref_count: evidence.sources.length,
    chronicle_source_hash_present: Boolean(memory.source_hash),
    chronicle_lineage_present: Boolean(memory.supersedes_id),
    chronicle_source_integrity: authority.integrity,
    chronicle_authority_level: authority.level,
    ...(memory.evidence_origin && { evidence_origin: memory.evidence_origin }),
    chronicle_authority_reason: authority.reason,
    chronicle_temporal_scope: authority.temporal_scope,
  };
}

function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item != null && item !== ""));
}
