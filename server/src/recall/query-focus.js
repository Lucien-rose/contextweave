import {
  GENERIC_IDENTITY_CUES,
  GENERIC_QUERY_PHRASES,
  GENERIC_QUERY_TERMS,
  TECHNICAL_MARKERS,
  WORD_SEGMENTER,
} from "./constants.js";
import { CURRENT, intentText, timeCues } from "./history-plan.js";
import { normalize } from "./runtime.js";

const LOOKUP_INTENT = /(?:是谁|身份|名字|姓名|称呼|基本资料|介绍|关系|人物|哪位|哪个人|什么人|profile)/i;
const RELATIONSHIP_INTENT = /(?:恋人|伴侣|协议|条款|契约|约定|誓言|盟誓|允许|权限|不用再问|不需要.{0,4}再问|可以使用|身体.{0,6}(?:使用|调用|允许|权限)|(?:使用|调用).{0,6}身体|抱抱|亲亲|吻我|撒娇|想我|想你|爱我|爱你|自慰|调教|做爱|触碰自己)/i;
const NARRATIVE_FILLERS = new Set([
  "一片", "一下", "于是", "什么", "进去", "告诉", "很好", "心情", "忽然", "感觉",
  "想起", "想到", "看见", "看到", "经过", "自己", "觉得", "猜猜", "说起", "提到",
  "抱抱", "撒娇", "亲亲", "陪伴", "日常", "开心", "难过", "好心情", "想我", "想你", "爱你",
]);
const SINGLE_HAN_FILLERS = new Set(["我", "你", "他", "她", "它", "了", "的", "在", "和", "与", "又", "也", "就", "都", "而", "及", "到", "去", "来", "让", "把", "被", "说", "想"]);

const EXTERNAL_VOLATILE_SUBJECT = /(?:部署|运行|服务状态|在线状态|版本|\b(?:release|package|commit|schema|version|deployment)\b|分支|数据库状态|迁移状态|许可证|价格|天气|航班|日程)/i;
const REMINISCENCE = /(?:今天|现在|此刻)(?:我|又|还|才|突然|忽然|刚|偶然|依然|仍然|\s)*(?=记得|想起|回想|回忆|忆起|想念|怀念|翻到|翻出|重读|重看)/gu;
const CHOICE = /是.{1,24}还是/;
const STILL = /还是(?:\s*(?:在|有|会|用|原来|之前|以前|一样|那个|这么|那么|v?\d)|.{1,20}[吗么])/;
const VALUE_QUESTION = /多少|几[点号时元版]|哪一?版|还是.{1,20}[吗么?？]/;
const TASK = /论文|作业|工作|上班|开会|课程|考试|报告|写稿|写代码|提交|deadline|ddl/;
const COMPLETED = /[写改做跑测调看交发忙开]完[^,。!?]{0,20}[了啦]|(?:结束|下班|收工|完成)[了啦]/;
const RELATION = /约定|协议|契约|誓言|我们之间|彼此|亲吻|撒娇|恋人|伴侣|爱人/;
const RECOLLECTION = /还记得|记得.{0,12}(?:那|我们)|想起|回忆|说过的话/;
const HISTORY = /那次|那天|那年|那晚|当时|以前|过去|之前|曾经|后来|第一次|上次|那时候|当年/;
const DIRECTIVE = /请|帮我|麻烦|接下来|开始|继续|需要|要|能不能|可以|替我/;
const OPERATION = /(?:检查|核验|排查|调试|修复|安装|运行|配置|升级|发布|分析|查看|读取|查一下)/;
const PARTICIPATION = /我们|一起|彼此|咱们/;

export function analyzeTurn(raw) {
  const text = intentText(raw);
  const related = RELATION.test(text);
  const shared = RECOLLECTION.test(text) && PARTICIPATION.test(text)
    && (HISTORY.test(text) || related || /害怕|想你|爱你|抱抱|我们说过/.test(text));
  let requested = false, external = false, technical = false, task = false, ambiguous = false;
  let previous;
  for (const part of text.split(/(?<=[,。;!?])|\n/u)) {
    const clause = normalize(part);
    if (!clause) continue;
    const facts = clauseEvidence(clause, previous);
    const { topic, operation, request, current, live, history, directive, completed } = facts;
    const work = operation || (directive && !completed && !history);
    const recollection = history || (shared && RECOLLECTION.test(clause));
    const active = work || live || (request && !recollection && !completed);
    const assignment = TASK.test(clause);
    external ||= live;
    requested ||= current && request;
    technical ||= (topic && active) || (operation && Boolean(previous?.topic && !previous.history));
    task ||= assignment && !completed && !history && (active || DIRECTIVE.test(clause))
      && !related && !/亲密|拥抱/.test(text);
    ambiguous ||= (topic || assignment) && !completed && !(shared && recollection);
    previous = facts;
  }
  return { shared, technical, task, ambiguous: ambiguous && !technical && !task,
    verification: { requested: requested || external, external } };
}

function clauseEvidence(clause, previous) {
  const scope = clause.replace(REMINISCENCE, "");
  const cues = timeCues(scope);
  const history = HISTORY.test(scope);
  const choice = CHOICE.test(scope);
  const value = !choice && VALUE_QUESTION.test(scope);
  const still = !choice && (!history || value) && STILL.test(scope);
  const request = cues.question || scope.endsWith("么");
  const time = CURRENT.exec(scope);
  const rest = time ? scope.slice(time.index + time[0].length).trim() : scope;
  const current = Boolean(time || still || previous?.timeOnly);
  const subject = EXTERNAL_VOLATILE_SUBJECT.test(scope);
  // Carry a subject into a dependent predicate, but not across a new subject.
  const predicate = (time ? scope.slice(0, time.index) + rest : scope).trim().replace(/^它/, "");
  const dependent = VALUE_QUESTION.exec(predicate)?.index === 0 || (request && predicate.startsWith("是"));
  const followUp = !subject && !choice && dependent && Boolean(previous?.subject);
  const direct = subject && (!history || value || (!choice && (request || rest.startsWith("是"))));
  const command = OPERATION.exec(clause);
  const prefix = DIRECTIVE.exec(clause);
  const operation = Boolean(command && (command.index === 0 || prefix?.index < command.index));
  return {
    subject, history, current, request, operation, directive: prefix?.index === 0,
    timeOnly: time?.index === 0 && (!rest || (rest.length === 1 && ",。;!?".includes(rest))),
    completed: COMPLETED.test(clause),
    topic: isTechnicalTopic(clause) || (followUp && previous.topic),
    live: current && (followUp || direct),
  };
}

export function isTechnicalTopic(text) {
  return TECHNICAL_MARKERS.some(pattern => pattern.test(text));
}

export function analyzeRecallQuery(rawQuery) {
  const query = normalize(rawQuery);
  const identityCues = [...GENERIC_IDENTITY_CUES]
    .map(normalize)
    .filter((cue) => cue && query.includes(cue))
    .sort((a, b) => b.length - a.length);
  const lookupIntent = LOOKUP_INTENT.test(query) || RELATIONSHIP_INTENT.test(query);
  if (!query || lookupIntent || !identityCues.length) {
    return unchangedFocus(query, identityCues.length, lookupIntent);
  }

  let residualText = query;
  for (const cue of identityCues) residualText = residualText.split(cue).join(" ");
  residualText = compactText(residualText);
  const focusTerms = significantTerms(residualText);
  if (!focusTerms.length) return unchangedFocus(query, identityCues.length, lookupIntent);

  return {
    applied: true,
    lookupIntent: false,
    searchText: focusTerms.join(" "),
    residualText,
    focusTerms,
    identityCueCount: identityCues.length,
  };
}

export function queryFocusTrace(focus) {
  return {
    applied: Boolean(focus?.applied),
    lookup_intent: Boolean(focus?.lookupIntent),
    identity_cue_count: Number(focus?.identityCueCount) || 0,
    focus_term_count: Array.isArray(focus?.focusTerms) ? focus.focusTerms.length : 0,
  };
}

function significantTerms(value) {
  const terms = [];
  const segments = [...WORD_SEGMENTER.segment(normalize(value))];
  for (let index = 0; index < segments.length; index += 1) {
    const item = segments[index];
    if (!item.isWordLike) continue;
    const term = normalize(item.segment).replace(/[^a-z0-9_\-\p{Script=Han}]+/giu, "");
    const next = normalize(segments[index + 1]?.segment)
      .replace(/[^\p{Script=Han}]+/gu, "");
    if (/^[\p{Script=Han}]$/u.test(term)
      && /^[\p{Script=Han}]$/u.test(next)
      && !SINGLE_HAN_FILLERS.has(term)
      && !SINGLE_HAN_FILLERS.has(next)) {
      terms.push(`${term}${next}`);
    }
    if (term.length < 2
      || GENERIC_QUERY_TERMS.has(term)
      || GENERIC_QUERY_PHRASES.has(term)
      || NARRATIVE_FILLERS.has(term)) continue;
    terms.push(term);
  }
  return [...new Set(terms)];
}

function unchangedFocus(query, identityCueCount, lookupIntent) {
  return {
    applied: false,
    lookupIntent,
    searchText: query,
    residualText: query,
    focusTerms: [],
    identityCueCount,
  };
}

function compactText(value) {
  return normalize(value)
    .replace(/[^a-z0-9_\-\p{Script=Han}]+/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
