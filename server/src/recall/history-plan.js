const PAST = /过去|以前|曾经|当时|原本|原先|早先|从前|此前|之前|最初|最早|旧的|历史|\b(?:formerly|previous(?:ly)?|prior)\b/i;
const STATE = /方案|计划|偏好|状态|版本|设置|配置|喜欢|习惯|使用|采用/;
const OLD_VERSION = /旧(?:版|方案|计划|偏好|状态|记录|设置|配置|条款|约定)|最早一版|初版|上一版|前一版|(?:修改|修订|更新|替换|纠正|更改)前|\b(?:old|previous|prior|earliest|original)\s+(?:version|plan|preference|state|record|setting|agreement)\b/i;
const COMPARE = /变化|变迁|演变|区别|差别|相比|对比|比较|后来呢|怎么变|如何变|\b(?:changes?|changed|compar(?:e|ing|ison)|differences?|evolution|evolved?)\b/i;
export const CURRENT = /今天|现在|如今|当前|目前|现行|最新版|现时|此刻|仍然|\b(?:today|now|current(?:ly)?|latest)\b/i;
const QUESTION = /什么|为何|怎么|怎样|如何|哪|何时|是否|有没有|是不是|吗|谁|几|多少|[?？]|\b(?:what|why|how|when|which|who)\b/i;
const LOOKUP = /查|找|读|回忆|追溯|核对|确认|告诉我|讲讲|说说|展开|列出|\b(?:show|tell|find|lookup|recall|check|verify|confirm)\b/i;

export function timeCues(query) {
  const question = QUESTION.test(query);
  return { current: CURRENT.test(query), question, request: question || LOOKUP.test(query) };
}

const QUOTES = /“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》|"[^"]*"|`[^`]*`/gu;

// A quotation can match a record without issuing the request inside it.
export function intentText(raw) {
  return String(raw || "").normalize("NFKC").toLowerCase().replace(QUOTES, quoted => {
    const cues = timeCues(quoted.slice(1, -1));
    return cues.current || cues.request ? " " : quoted;
  });
}

function refersToOldState(query) {
  if (OLD_VERSION.test(query)) return true;
  // Keep time and state in the same clause. A past event alone says nothing about version.
  return query.split(/[，。；！？,;!?]/).some(clause => {
    const past = PAST.exec(clause);
    if (!past) return false;
    const tail = clause.slice(past.index + past[0].length);
    return STATE.test(tail) || (/原本|原先|早先/.test(past[0]) && /写|准备|允许|规定|设定/.test(tail));
  });
}

export const HISTORICAL_ROUTE_SCHEMA = "historical-route-v1";

export function historicalSuppressionReason(plan, memory, historicalFamilyKeys, {
  contextualMatch = true, canonicalMatchReason = "",
} = {}) {
  if (!plan.superseded_state_reference || plan.historical_intent || memory.status !== "active") return null;
  if (historicalFamilyKeys.has(memory.family_key)) return "historical-state-unrequested";
  if (!contextualMatch && canonicalMatchReason === "semantic-overlap") {
    return "nominal-historical-weak-match";
  }
  return null;
}

export function resolveHistoricalRoute(rawQuery) {
  // A request in another sentence cannot open a version mentioned in passing.
  const sentences = intentText(rawQuery).match(/[^。!?;.\n]+[?]?/g) || [];
  let historicalReference = false, supersededStateIntent = false;
  let historicalIntent = false, comparisonIntent = false;
  for (const sentence of sentences) {
    const oldState = refersToOldState(sentence);
    if (!oldState && !PAST.test(sentence)) continue;
    historicalReference = true;
    supersededStateIntent ||= oldState;
    const { current, request } = timeCues(sentence);
    comparisonIntent ||= (current || oldState) && COMPARE.test(sentence) || (current && request && oldState);
    historicalIntent ||= comparisonIntent || (request && oldState);
  }

  if (historicalIntent) {
    return Object.freeze({
      schema_version: HISTORICAL_ROUTE_SCHEMA,
      state_scope: comparisonIntent ? "current-and-history" : "historical",
      historical_reference: true, historical_intent: true, compare_current: comparisonIntent,
      candidate_statuses: Object.freeze(comparisonIntent ? ["active", "superseded"] : ["superseded"]),
      reason: comparisonIntent ? "explicit-state-comparison" : "explicit-historical-information-request",
    });
  }
  return Object.freeze({
    schema_version: HISTORICAL_ROUTE_SCHEMA,
    state_scope: "current",
    historical_reference: historicalReference,
    superseded_state_reference: supersededStateIntent,
    historical_intent: false,
    compare_current: false,
    candidate_statuses: Object.freeze(["active"]),
    reason: historicalReference
      ? supersededStateIntent ? "historical-reference-without-information-request" : "event-recollection"
      : "default-current-state",
  });
}
