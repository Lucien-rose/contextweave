import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createDemoRepository } from "../../demo/recall-repository.js";
import { prepareQueryContext } from "../src/recall/query-representation.js";
import { sourceAuthorityForMemory } from "../src/recall/chronicle-evidence.js";
import { progressiveRecall } from "../src/recall/progressive.js";

const fixture = JSON.parse(readFileSync(new URL("../../demo/fixtures/recall-core.json", import.meta.url), "utf8"));
const input = { context: "private", intimacyMode: "off", recordRecall: false, shadowMode: "off" };

test("exported core runs real recall with only a repository and synthetic records", async () => {
  const repository = createDemoRepository(fixture.memories);
  const direct = await progressiveRecall(repository, { ...input, query: "Cobalt release decision" });
  assert.deepEqual(direct.memories.map(({ id }) => id), ["demo:decision"]);
  assert.equal(direct.memories[0].recall_tier, "T0");
  assert.equal(direct.trace.pipeline_passes, 1);
  const contextual = await progressiveRecall(repository, { ...input, query: "Which plan did we settle on?",
    queryRepresentation: { topics: ["Cobalt deployment"] } });
  assert.deepEqual(contextual.memories.map(({ id }) => id), ["demo:decision"]);
  assert.equal(contextual.memories[0].recall_tier, "T1");
  const unrelated = await progressiveRecall(repository, { ...input, query: "telescope optics" });
  assert.deepEqual(unrelated.memories, []);
  const blocked = await progressiveRecall(repository, { ...input, query: "Cobalt release decision",
    recallControl: { mode: "no_recall", source: "client" } });
  assert.deepEqual(blocked.memories, []);
});

test("exported orchestrator accepts vector functions without private runtime imports", async () => {
  const calls = [];
  const vectors = {
    primary: async () => { calls.push("primary"); return { enabled: true, mode: "on", items: [] }; },
    association: async ({ seedIds }) => {
      calls.push(seedIds);
      return { enabled: true, mode: "on", items: [] };
    },
  };
  const result = await progressiveRecall(createDemoRepository(fixture.memories),
    { ...input, query: "Cobalt release decision" }, vectors);
  assert.deepEqual(calls, ["primary", ["demo:decision"]]);
  assert.equal(result.trace.pipeline_passes, 2);
  assert.equal(result.memories[0].id, "demo:decision");
});

test("a quoted question, a past event and a fresh state request have distinct scopes", () => {
  const text = "那次版本更新的海报，我现在还留着。";
  for (const query of [text, "海报上写着『旧版本是什么？』", "海报上写着“现在部署版本是哪一版？”"]) {
    const { turn, recallPlan } = prepareQueryContext(query);
    assert.equal(turn.technical, false);
    assert.equal(turn.verification.external, false);
    assert.deepEqual(recallPlan.candidate_statuses, ["active"]);
  }
  const live = prepareQueryContext(text + "现在部署版本是哪一版？");
  assert.equal(live.turn.verification.external, true);
  assert.equal(live.turn.technical, true);
  assert.deepEqual(live.recallPlan.candidate_statuses, ["active"]);
  assert.deepEqual(prepareQueryContext("旧版本是什么？").recallPlan.candidate_statuses, ["superseded"]);
  assert.deepEqual(prepareQueryContext("Compare the old version with the current version.").recallPlan.candidate_statuses,
    ["active", "superseded"]);
});

test("verification uses structured provenance and ignores filenames and partial section matches", () => {
  const source = { source_file: "notes.md", source_section: "release notes", source_hash: "rev-2" };
  const level = fields => sourceAuthorityForMemory({ ...source, ...fields }).level;
  assert.equal(level({ source_file: "live-runtime-status.md" }), level({}));
  assert.equal(level({ source_section: "not-verified" }), "provenance-complete");
  assert.equal(level({ source_section: "verified" }), "authoritative");
  assert.equal(level({ source_section: "verified", source_role: "record" }), "provenance-complete");
  assert.equal(level({ source_role: "authoritative", source_hash: " " }), "unverified");
  assert.equal(level({ source_role: "authoritative", evidence_origin: "retelling" }), "provenance-complete");
  assert.equal(level({ source_role: "authoritative", status: "superseded" }), "provenance-complete");
});
