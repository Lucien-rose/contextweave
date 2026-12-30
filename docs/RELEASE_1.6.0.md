# ContextWeave 1.6.0 — Recall and source evidence

## What changes

- A question quoted inside a recollection stays searchable. A separate request for a current value can still trigger `VERIFY`. A reference to a past event alone leaves the default revision scope unchanged.
- Context Lens reuses the turn analysis and ranks selective terms with a single pass over candidate fields. An ambiguous technical mention needs corroboration before it can activate a contextual match.
- Local recall checks attributed sources before preparing the optional Jev request. An exact user quote can supply direct evidence. Assistant statements and retellings count as supporting evidence. System, developer, tool, injection, inference and current-turn sources are excluded from automatic recall.
- Jev observation keeps the local selection. Timeouts, incomplete provider replies and intervening database writes fall back to local judgment. A source-only edit can invalidate an in-flight decision. The model-facing guidance is shorter and the delivery receipt stays separate.
- The default SQLite path works without external models. Source classification uses the metadata provided by the host. Legacy records without attribution retain their ordinary recall behavior.

## Host integration

HTTP `POST /api/v1/recall` and MCP `moss_recall` accept the same optional field. The TypeScript and Python SDK source types include it.

```json
{
  "query": "Which color did we choose for the harbor signs?",
  "current_message_ref": { "conversation_id": "room-42", "message_id": "entry-7" }
}
```

Supply both IDs from the host when available. Store the same pair in the original evidence's `source_context`, alongside `speaker` and `content`. The pair excludes only a matching turn. Reusing a message ID in another conversation is fine. Omit the field for clients without this information. The pair is used for filtering and stays out of the Jev candidate payload.

## Upgrade

Back up SQLite before upgrading. Startup adds a nullable `memories.source_role` column. The internal storage adapter distinguishes `record`, `historical` and `authoritative`. When no role is stored, only exact legacy section codes (such as `verified` and `runtime-status`) can confer authority. Filenames never do. Ranking also requires a complete source identity. A changed assertion with the same source hash loses its authority. The `VERIFY` route still requires a current external check.

## Validation and limits

The backend tests cover quoted requests, source integrity, cross-conversation message IDs, observation, timeout and source changes during judgment. The SDK suites cover generated request types, client integration and packaging.

For a local regression check, we ran `npm run evaluate:product-core` on the 1.5.1 baseline and this revision with matching synthetic ID sequences. In each of three paired runs, all 106 questions returned identical ranked IDs across versions. The diagnostic counted at least one extra result on 77 of 106 questions in both versions. This small fixture measures local retrieval only. It offers no evidence of better general accuracy or more natural generated replies.

## 中文说明

本次更新区分引用、回忆和当下核验请求。系统消息、推断和已标记的当前消息不进入自动召回。助手原话与转述只作为辅助材料。不开启外部模型也能使用本地判断。Jev 等待期间如果来源变化，旧判断失效，系统重新读取本地记录。

升级前请备份 SQLite。新字段随启动自动添加。旧客户端可继续使用原参数。需要排除当前消息时，由宿主传入上面的会话与消息编号，两个编号同时吻合才排除。

三组配对回归中，新旧版本对 106 道合成题返回的记录及顺序逐题一致。两版都有 77 题至少多返回了一条记录。该评测只覆盖本地检索，无法衡量实际对话的自然程度。
