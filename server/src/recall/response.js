import { excerpt } from "./presentation.js";

export function recallResponse(recalled, { query, separateBackground = true } = {}) {
  const background = recalled.background_memories || [];
  const route = recalled.trace.route;
  return {
    query: query.length > 256 ? excerpt(query, 256) : query, route, verification: recalled.verification,
    memories: separateBackground ? recalled.memories : [...recalled.memories, ...background],
    background_memories: separateBackground ? background : [],
    background_mode: separateBackground ? "separate" : "combined",
    ...(recalled.delivery ? { delivery: recalled.delivery } : {}),
    ...(recalled.receipt ? { receipt: recalled.receipt } : {}),
    guidance: recalled.verification?.guidance || (route === "NO_RECALL"
      ? "No memory returned."
      : "T0 direct, T1 supporting, T2 associative. Background is optional. Expand cues for exact details."),
  };
}
