import { safeJsonObject } from "./lib/json.js";
import { readSourceMaterial, recordSourceMaterial } from "./source-materials.js";

export function appendMemoryEvidence(db, memoryId, sourceRefs) {
  if (!Array.isArray(sourceRefs) || sourceRefs.length === 0) return listMemoryEvidence(db, memoryId);
  const insert = db.prepare(`
    INSERT INTO memory_evidence (
      memory_id, source_type, source_id, excerpt, occurred_at,
      metadata_json, material_id, source_hash, written_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(memory_id, source_type, source_id) DO UPDATE SET
      excerpt = COALESCE(memory_evidence.excerpt, excluded.excerpt),
      occurred_at = COALESCE(memory_evidence.occurred_at, excluded.occurred_at),
      metadata_json = CASE
        WHEN memory_evidence.metadata_json = '{}' THEN excluded.metadata_json
        ELSE memory_evidence.metadata_json
      END,
      material_id = COALESCE(memory_evidence.material_id, excluded.material_id),
      source_hash = COALESCE(memory_evidence.source_hash, excluded.source_hash),
      written_at = COALESCE(memory_evidence.written_at, excluded.written_at)
  `);
  const now = new Date().toISOString();
  for (const source of sourceRefs) {
    const material = source.material_id
      ? readSourceMaterial(db, source.material_id)
      : recordSourceMaterial(db, source);
    insert.run(
      memoryId,
      String(source.source_type || "unknown"),
      String(source.source_id || "unknown"),
      source.excerpt || null,
      source.occurred_at || null,
      JSON.stringify(source.metadata || {}),
      material?.id || source.material_id || null,
      source.source_hash || material?.content_hash || null,
      source.written_at || material?.written_at || null,
      now,
    );
  }
  return listMemoryEvidence(db, memoryId);
}

export function listMemoryEvidence(db, memoryId) {
  return db.prepare(`
    SELECT source_type, source_id, excerpt, occurred_at, metadata_json,
           material_id, source_hash, written_at, created_at
    FROM memory_evidence
    WHERE memory_id = ?
    ORDER BY COALESCE(occurred_at, created_at), id
  `).all(memoryId).map((row) => {
    const material = row.material_id ? readSourceMaterial(db, row.material_id) : null;
    const metadata = safeJsonObject(row.metadata_json);
    const integrity = integrityFor(row, material);
    return {
      source_type: row.source_type,
      source_id: row.source_id,
      excerpt: row.excerpt,
      occurred_at: row.occurred_at,
      written_at: row.written_at,
      source_hash: row.source_hash,
      material_id: row.material_id,
      source_integrity: integrity,
      source_authority: String(metadata.authority || "unverified"),
      coverage: material ? "context" : row.excerpt ? "excerpt" : "identity",
      backfill_state: material ? "complete" : "pending",
      context_available: Boolean(material),
      speaker: material?.speaker || metadata.speaker || null,
      content_version: material?.content_version || null,
      metadata,
      recorded_at: row.created_at,
    };
  });
}

export function withMemoryEvidence(db, memory) {
  const evidence = listMemoryEvidence(db, memory.id);
  return {
    ...memory,
    evidence,
    timeline: {
      event_time: memory.event_date || evidence.find((item) => item.occurred_at)?.occurred_at || null,
      written_at: memory.created_at,
      updated_at: memory.updated_at,
    },
  };
}

function integrityFor(evidence, material) {
  if (material && evidence.source_hash === material.content_hash) return "complete";
  if (material) return "hash-unverified";
  if (evidence.source_type === "unknown" || evidence.source_id === "unknown") return "incomplete";
  return evidence.excerpt ? "partial" : "referenced";
}

// Only text matching a single attributed source can be a quotation.
function evidenceOrigin(row, meta) {
  const normalize = role => typeof role === "string" ? role.trim().toLowerCase() : "";
  const roles = new Set([row.speaker, meta.speaker, meta.role].map(normalize).filter(Boolean));
  const type = normalize(row.source_type);
  if (roles.size && ["user", "assistant"].includes(type)) roles.add(type);
  const types = [type, normalize(meta.origin), ...roles];
  if (types.some(t => ["system", "developer", "tool", "injection"].includes(t))) return "system";
  if (types.includes("inference")) return "inference";
  if (types.includes("current-turn")) return "current-turn";
  if (type === "memory" || types.includes("retelling")) return "retelling";
  if (!roles.size) return type === "assistant" ? "retelling" : null;
  const speaker = normalize(row.speaker);
  if (row.exact && roles.size === 1 && ["user", "assistant"].includes(speaker)) return speaker + "-quote";
  return "retelling";
}

export const excludedOrigin = origin => ["system", "current-turn", "inference"].includes(origin);

export const indirectOrigin = memory => ["retelling", "assistant-quote"].includes(memory.evidence_origin);

function mergeOrigin(prior, origin) {
  if (!origin || excludedOrigin(prior)) return prior;
  return prior && prior !== origin && !excludedOrigin(origin) ? "retelling" : origin;
}

export function recallOrigins(db, { currentMessage } = {}) {
  const origins = new Map();
  const refs = db.prepare(`SELECT e.memory_id, e.source_type, e.metadata_json,
    s.speaker, s.message_id, s.conversation_id,
    (e.source_hash = s.content_hash AND s.content_hash = m.content_hash AND s.content = m.content) AS exact
    FROM memory_evidence e JOIN memories m ON m.id = e.memory_id
    LEFT JOIN source_materials s ON s.id = e.material_id AND s.source_type = e.source_type AND s.source_id = e.source_id`);
  for (const row of refs.iterate()) {
    const prior = origins.get(row.memory_id);
    if (excludedOrigin(prior)) continue;
    const meta = safeJsonObject(row.metadata_json);
    const current = currentMessage?.conversation_id && currentMessage.message_id && [row, meta].some(source =>
      source.conversation_id === currentMessage.conversation_id && source.message_id === currentMessage.message_id);
    const origin = current ? "current-turn" : evidenceOrigin(row, meta);
    if (origin) origins.set(row.memory_id, mergeOrigin(prior, origin));
  }
  return origins;
}
