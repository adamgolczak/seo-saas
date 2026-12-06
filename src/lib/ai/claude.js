// One skill = one Claude API call (skills/README.md): system prompt = the
// skill files loaded verbatim, user message = the input JSON. Every call is
// logged in `api_calls` with its token usage, priced from `price_book`.
//
// Request shape checked against the official docs and SDK 1.17.0 on
// 2026-12-04: streaming + finalMessage(), adaptive thinking on by default on
// Haiku 5.5 (so `thinking` is omitted), effort in `output_config`.
import Anthropic from "@anthropic-ai/sdk";
import { getConfig } from "../config.js";
import { withApiCall } from "../costs.js";
import { systemPrompt } from "../skills.js";

export const MODELS = Object.freeze({
  // site-brief-builder (CLAUDE.md: Haiku for the brief builder)
  brief: "claude-haiku-5-5",
  // keyword-planner: Haiku first, one retry on Sonnet when checkPlan fails (D6)
  planner: "claude-haiku-5-5",
  plannerRetry: "claude-sonnet-5-5",
  // source-summarizer and fact-checker (CLAUDE.md: Haiku for source
  // summaries and fact check); content-writer on Sonnet (M5).
  summarizer: "claude-haiku-5-5",
  factCheck: "claude-haiku-5-5",
  writer: "claude-sonnet-5-5",
});

// Haiku 5.5 prices a whole request higher when its prompt (input + cache
// reads + cache writes) is over 100,000 tokens. Those units are priced from
// the `<model>:long` rows in `price_book`.
const LONG_PROMPT_MODELS = { "claude-haiku-5-5": 100_000 };

/** Error the job should not retry (the same input fails the same way). */
export class PermanentAiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.permanent = true;
  }
}

let client;
export function getClient() {
  if (client) return client;
  const { anthropicApiKey } = getConfig();
  if (!anthropicApiKey) throw new PermanentAiError("ANTHROPIC_API_KEY is not set", "no_api_key");
  // The worker's pg-boss retries handle failures; keep the SDK's own short ones.
  client = new Anthropic({ apiKey: anthropicApiKey, maxRetries: 2 });
  return client;
}

/**
 * Billable units from a response's usage, for `price_book`. Batch results
 * are priced from the `<model>:batch` rows (half price, 2026-12-06).
 */
export function usageUnits(model, usage, { batch = false } = {}) {
  const input = usage?.input_tokens ?? 0;
  const output = usage?.output_tokens ?? 0;
  const cacheWrite = usage?.cache_creation_input_tokens ?? 0;
  const cacheRead = usage?.cache_read_input_tokens ?? 0;
  const threshold = LONG_PROMPT_MODELS[model];
  let item = threshold && input + cacheWrite + cacheRead > threshold ? `${model}:long` : model;
  if (batch) item = `${item}:batch`;
  const units = [
    { item, unit: "input_token", quantity: input },
    { item, unit: "output_token", quantity: output },
  ];
  if (cacheWrite) units.push({ item, unit: "cache_write_5m_token", quantity: cacheWrite });
  if (cacheRead) units.push({ item, unit: "cache_read_token", quantity: cacheRead });
  return units;
}

/**
 * Parse the model's JSON reply: strip stray code fences, then take the
 * outermost object (skills/README.md).
 */
export function parseJsonReply(text) {
  let t = String(text ?? "").trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("reply contains no JSON object");
  return JSON.parse(t.slice(start, end + 1));
}

export const RETRY_INSTRUCTION =
  "Fix every failure and return the complete corrected JSON object for the same input.";

/**
 * The conversation for one skill call. `retry` = { previousText, failures,
 * instruction? } turns it into a second attempt: the earlier reply as the
 * assistant turn, then the gate's failures ("one retry with failures
 * appended", skills/README.md). The last turn is the user's, so this is not
 * a prefill.
 */
export function skillMessages(input, retry) {
  const messages = [{ role: "user", content: JSON.stringify(input) }];
  if (retry) {
    messages.push({ role: "assistant", content: String(retry.previousText || "(no reply)") });
    messages.push({
      role: "user",
      content:
        "The app's quality gate rejected your previous answer:\n" +
        retry.failures.map((f) => `- ${f}`).join("\n") +
        `\n\n${retry.instruction ?? RETRY_INSTRUCTION}`,
    });
  }
  return messages;
}

/** The Messages API params for one skill call (also a Batch request's `params`). */
export async function skillRequest({
  skill,
  input,
  model,
  effort = "medium",
  maxTokens = 32_000,
  retry = null,
  presets = [],
}) {
  return {
    model,
    max_tokens: maxTokens,
    system: await systemPrompt(skill, presets),
    output_config: { effort },
    messages: skillMessages(input, retry),
  };
}

/**
 * Check a finished message and parse its JSON. Refusals and cut-off replies
 * throw PermanentAiError; an unparseable reply throws code `bad_json`
 * (not permanent: another sample usually parses).
 */
export function readReply(message, { maxTokens, apiCallId = null } = {}) {
  if (message.stop_reason === "refusal") {
    const category = message.stop_details?.category ?? "unknown";
    throw Object.assign(
      new PermanentAiError(`model declined the request (${category})`, "refusal"),
      { apiCallId },
    );
  }
  if (message.stop_reason === "max_tokens") {
    throw Object.assign(
      new PermanentAiError(`reply cut off at max_tokens (${maxTokens})`, "max_tokens"),
      { apiCallId },
    );
  }
  const text = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  try {
    return { json: parseJsonReply(text), text };
  } catch (err) {
    throw Object.assign(new Error(`unparseable reply: ${err.message}`), {
      code: "bad_json",
      text,
      apiCallId,
    });
  }
}

/**
 * Run one skill. `meta` is the `api_calls` attribution (customerId, siteId,
 * briefRunId, pgbossJobId, purpose ...). `retry` see skillMessages().
 * `presets`: prompt preset names appended to the system prompt (D62).
 * Returns { json, text, message, apiCallId }.
 * Refusals and cut-off replies throw PermanentAiError after the call is
 * logged (it was billed).
 */
export async function runSkill({
  skill,
  input,
  model,
  effort = "medium",
  maxTokens = 32_000,
  meta,
  sdk,
  retry = null,
  presets = [],
}) {
  const params = await skillRequest({ skill, input, model, effort, maxTokens, retry, presets });
  const anthropic = sdk ?? getClient();
  let apiCallId = null;
  const message = await withApiCall(
    { provider: "anthropic", operation: "messages.create", modelRequested: model, ...meta },
    async ({ apiCallId: id }) => {
      apiCallId = id;
      const stream = anthropic.messages.stream(params);
      const msg = await stream.finalMessage();
      return {
        result: msg,
        units: usageUnits(model, msg.usage),
        usageRaw: msg.usage,
        modelServed: msg.model,
        providerRequestId: msg.id,
      };
    },
  );
  const { json, text } = readReply(message, { maxTokens, apiCallId });
  return { json, text, message, apiCallId };
}
