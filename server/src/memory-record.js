import { createHash } from "node:crypto";

export const REPAIRABLE_MEMORY_KINDS = new Set([
  "memory", "shared-memory", "context-memory", "intimate-agreement", "quote", "handoff",
  "profile", "anchor", "procedural", "decision",
]);
export const REPAIRABLE_SENSITIVITIES = new Set(["personal", "private", "sensitive", "intimate"]);
export const REPAIRABLE_SCOPES = new Set(["private_general", "private_relationship"]);
export const REPAIRABLE_ACTIVATION_POLICIES = new Set(["explicit_trigger", "relationship_contextual", "scene_only"]);
export const REPAIRABLE_LOAD_POLICIES = new Set(["contextual", "deep-rotate", "manifest-always", "explicit-only"]);

export function declaredPolicyDefaults(row) {
  const intimate = row.sensitivity === "intimate";
  const standingAgreement = intimate && row.kind === "intimate-agreement" && Boolean(row.standing_opt_in);
  return {
    scope: intimate ? "private_relationship" : "private_general",
    activation_policy: standingAgreement ? "relationship_contextual" : "explicit_trigger",
    egress_policy: "local_only",
  };
}

// Old stores used exact section codes. A filename or free-form heading is never a credential.
const historical = new Set(["historical", "history", "archived", "archive", "superseded", "old", "old_record", "历史", "旧"]);
const verified = new Set(["authoritative", "verified", "runtime-status", "权威", "已核验"]);

export function sourceRole({ source_role, source_section }) {
  if (source_role != null) return ["authoritative", "historical"].includes(source_role) ? source_role : "record";
  const code = String(source_section ?? "").trim().toLowerCase();
  return historical.has(code) ? "historical" : verified.has(code) ? "authoritative" : "record";
}

export function contentHash(content) {
  return createHash("sha256").update(String(content || ""), "utf8").digest("hex");
}

