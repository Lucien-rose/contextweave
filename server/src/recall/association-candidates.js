import { selectiveMemoryCues } from "./association.js";
import { round } from "./runtime.js";

export function discoverCueAssociations(memories, seeds, { perSeedLimit = 8 } = {}) {
  const records = [...new Map(memories
    .filter((memory) => memory?.id && memory.status === "active")
    .map((memory) => [memory.id, memory])).values()];
  const seedIds = new Set(seeds.map((seed) => seed?.id).filter(Boolean));
  const cuesById = new Map(records.map((memory) => [memory.id, selectiveMemoryCues(memory)]));
  const postings = cuePostings(cuesById);
  const limit = Math.max(1, Number(perSeedLimit) || 1);
  const items = [];

  for (const seed of seeds) {
    const candidates = new Map();
    for (const cue of selectiveMemoryCues(seed)) {
      for (const candidateId of postings.get(cue) || []) {
        if (seedIds.has(candidateId)) continue;
        if (!candidates.has(candidateId)) candidates.set(candidateId, new Set());
        candidates.get(candidateId).add(cue);
      }
    }
    const ranked = [...candidates].map(([id, sharedSet]) => {
      const shared = [...sharedSet].sort((left, right) => compareCue(left, right, postings));
      if (!shared.some((cue) => cue.length >= 3) && shared.length < 2) return null;
      const cue = shared[0];
      const cueScore = shared.reduce((score, value) =>
        score + Math.log((records.length + 1) / (postings.get(value)?.size || 1)), 0);
      return {
        id,
        seed_id: seed.id,
        qualified: true,
        similarity: 0,
        threshold: 0,
        cue,
        cue_score: round(cueScore),
        cue_document_frequency: postings.get(cue)?.size || 0,
        shared_cue_count: shared.length,
        association_sources: ["cue"],
      };
    }).filter(Boolean)
      .sort((left, right) => left.cue_document_frequency - right.cue_document_frequency
        || right.shared_cue_count - left.shared_cue_count
        || right.cue_score - left.cue_score
        || compareText(left.id, right.id))
      .slice(0, limit)
      .map((item, index) => ({ ...item, cue_rank: index + 1 }));
    items.push(...ranked);
  }
  return items;
}

function cuePostings(cuesById) {
  const postings = new Map();
  for (const [id, cues] of cuesById) for (const cue of cues) {
    if (!postings.has(cue)) postings.set(cue, new Set());
    postings.get(cue).add(id);
  }
  return postings;
}

function compareCue(left, right, postings) {
  return (postings.get(left)?.size || 0) - (postings.get(right)?.size || 0)
    || right.length - left.length
    || compareText(left, right);
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
