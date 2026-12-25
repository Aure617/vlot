/** One small interface over the text models, so the cheapest one can be swapped in at any time. */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { apiKey, config, type KeyName } from "../config.ts";
import { settings, spend } from "../db.ts";
import { ollamaModels, pickLocalModel } from "./ollama.ts";
import type { TextProviderId } from "../../shared/types.ts";

export interface TextModel { provider: TextProviderId; model: string; label: string }

/** Cheapest good default at each provider. Prices are dollars per million tokens, checked on 25 December 2026. */
export const DEFAULT_MODELS: Record<TextProviderId, { model: string; label: string }> = {
  openrouter: { model: "deepseek/deepseek-v4.1-flash-1214", label: "DeepSeek V4.1 Flash (OpenRouter)" },
  anthropic: { model: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  gemini: { model: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
  openai: { model: "gpt-6-luna", label: "GPT-6 Luna" },
  ollama: { model: "", label: "Ollama" },
};
const PRICES: Record<string, [input: number, output: number]> = {
  "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-6": [2, 10], "claude-opus-5-6": [4, 20],
  "gemini-3.5-flash-lite": [0.3, 2.5], "gemini-3.8-flash": [1.5, 7.5], "gpt-6-luna": [0.1, 0.5],
  "deepseek/deepseek-v4.1-flash-1214": [0.04, 0.22],
};

export class TextUnavailable extends Error {
  constructor() {
    super("No AI model is ready. Add a key in Settings, or start Ollama.");
  }
}
export class TextFailed extends Error {}

const ORDER: TextProviderId[] = ["openrouter", "anthropic", "gemini", "openai", "ollama"];

export async function textModel(): Promise<TextModel | null> {
  const s = settings();
  const wanted = s.textProvider !== "auto" ? s.textProvider : ((process.env.TEXT_PROVIDER || "auto") as TextProviderId | "auto");
  for (const provider of wanted === "auto" ? ORDER : [wanted]) {
    if (provider === "ollama") {
      const installed = await ollamaModels();
      if (!installed) continue;
      const pick = s.textModel && installed.includes(s.textModel) ? { name: s.textModel, installed: true } : pickLocalModel(installed);
      if (pick.installed) return { provider, model: pick.name, label: `${pick.name} (Ollama)` };
    } else if (apiKey(provider as KeyName)) {
      const custom = wanted !== "auto" ? s.textModel || process.env.TEXT_MODEL?.trim() : "";
      const d = DEFAULT_MODELS[provider];
      return { provider, model: custom || d.model, label: custom || d.label };
    }
  }
  return null;
}

const ENDPOINTS = {
  gemini: () => `${config.geminiUrl}/v1beta/openai/chat/completions`,
  openai: () => `${config.openaiUrl}/v1/chat/completions`,
  openrouter: () => `${config.openrouterUrl}/chat/completions`,
} as const;

const claude = () => new Anthropic({ apiKey: apiKey("anthropic"), ...(config.anthropicUrl ? { baseURL: config.anthropicUrl } : {}), timeout: 120_000 });

type Message = { role: "user" | "assistant"; content: string };
export interface Ask { what: string; system: string; messages: Message[]; maxTokens: number; /** Only for local models: the paid ones no longer accept it. */ temperature?: number }

function costOf(m: TextModel, input: number, output: number) {
  if (m.provider === "ollama") return 0;
  const [i, o] = PRICES[m.model] ?? [0, 0];
  return (input * i + output * o) / 1e6;
}

function headers(provider: "gemini" | "openai" | "openrouter") {
  return { "content-type": "application/json", authorization: `Bearer ${apiKey(provider)}` };
}

/** Settings that keep each provider fast and cheap for short language tasks. */
function options(m: TextModel, maxTokens: number): Record<string, unknown> {
  switch (m.provider) {
    case "openrouter":
      // Cheapest host first, but only hosts that respect our output format and do not train on the text.
      return { max_tokens: maxTokens, reasoning: { enabled: false }, provider: { sort: "price", require_parameters: true, data_collection: "deny" } };
    case "openai":
      return { max_completion_tokens: maxTokens, reasoning_effort: "low" };
    default:
      return { max_tokens: maxTokens, reasoning_effort: "low" };
  }
}

async function httpError(res: Response, m: TextModel): Promise<never> {
  const body = (await res.text().catch(() => "")).slice(0, 400);
  if (res.status === 401 || res.status === 403) throw new TextFailed(`${m.label} refused the API key.`);
  if (res.status === 402) throw new TextFailed(`${m.label}: the account has no credit left.`);
  if (res.status === 429) throw new TextFailed(`${m.label} is busy or over its limit. Try again in a minute.`);
  throw new TextFailed(`${m.label} answered with an error (${res.status}). ${body}`);
}

function claudeError(e: unknown): never {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new TextFailed("Claude refused the API key.");
  if (e instanceof Anthropic.RateLimitError) throw new TextFailed("Claude is over its limit. Try again in a minute.");
  if (e instanceof Anthropic.APIConnectionError) throw new TextFailed("Could not reach Claude. Check the internet connection.");
  if (e instanceof Anthropic.APIError) throw new TextFailed(`Claude answered with an error (${e.status}). ${e.message.slice(0, 300)}`);
  throw e;
}

async function once<T>(m: TextModel, schema: z.ZodType<T>, ask: Ask): Promise<{ data: T; cost: number }> {
  if (m.provider === "anthropic") {
    try {
      const r = await claude().messages.parse({
        model: m.model, max_tokens: ask.maxTokens + 4000, system: ask.system, messages: ask.messages,
        output_config: { effort: "low", format: zodOutputFormat(schema) },
      });
      const cost = costOf(m, r.usage.input_tokens, r.usage.output_tokens);
      if (r.stop_reason !== "end_turn" || !r.parsed_output) throw new TextFailed(`Claude stopped early (${r.stop_reason}).`);
      return { data: r.parsed_output as T, cost };
    } catch (e) {
      return claudeError(e);
    }
  }

  const jsonSchema = z.toJSONSchema(schema);
  if (m.provider === "ollama") {
    // Ollama silently drops the start of a text that does not fit, so long conversations get more room.
    const needed = (ask.system.length + ask.messages.reduce((n, x) => n + x.content.length, 0)) / 3 + ask.maxTokens;
    const res = await fetch(`${config.ollamaUrl}/api/chat`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: m.model, stream: false, think: false, format: jsonSchema, keep_alive: "15m",
        messages: [{ role: "system", content: ask.system }, ...ask.messages],
        options: { num_ctx: needed > 8000 ? 16384 : 8192, num_predict: ask.maxTokens, temperature: ask.temperature ?? 0.3 },
      }),
      signal: AbortSignal.timeout(600_000),
    });
    if (!res.ok) await httpError(res, m);
    const body = (await res.json()) as { message: { content: string } };
    return { data: schema.parse(JSON.parse(body.message.content)), cost: 0 };
  }

  const res = await fetch(ENDPOINTS[m.provider](), {
    method: "POST", headers: headers(m.provider),
    body: JSON.stringify({
      model: m.model, messages: [{ role: "system", content: ask.system }, ...ask.messages], ...options(m, ask.maxTokens + 2000),
      response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: jsonSchema } },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) await httpError(res, m);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } };
  const text = (body.choices?.[0]?.message?.content ?? "").replace(/^```(?:json)?\s*|\s*```$/g, "");
  const cost = body.usage?.cost ?? costOf(m, body.usage?.prompt_tokens ?? 0, body.usage?.completion_tokens ?? 0);
  return { data: schema.parse(JSON.parse(text)), cost };
}

/** Asks for structured data. Retries once when the model returns something malformed. */
export async function askJson<T>(schema: z.ZodType<T>, ask: Ask): Promise<{ data: T; cost: number; model: TextModel }> {
  const m = await textModel();
  if (!m) throw new TextUnavailable();
  let spent = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await once(m, schema, ask);
      spent += r.cost;
      spend(ask.what, spent);
      return { data: r.data, cost: spent, model: m };
    } catch (e) {
      const malformed = e instanceof SyntaxError || e instanceof z.ZodError;
      if (malformed && attempt === 0) continue;
      if (malformed) throw new TextFailed(`${m.label} returned an answer the app could not read.`);
      if (e instanceof Error && e.name === "TimeoutError") throw new TextFailed(`${m.label} took too long to answer.`);
      if (e instanceof TypeError) throw new TextFailed(`Could not reach ${m.label}.`);
      throw e;
    }
  }
}

/** Streams a spoken reply piece by piece, so the voice can start before the text is finished. */
export async function* streamReply(m: TextModel, ask: Omit<Ask, "what">, signal: AbortSignal, onCost: (usd: number) => void): AsyncGenerator<string> {
  if (m.provider === "anthropic") {
    try {
      const stream = claude().messages.stream(
        { model: m.model, max_tokens: ask.maxTokens + 1000, system: [{ type: "text", text: ask.system, cache_control: { type: "ephemeral" } }], messages: ask.messages, output_config: { effort: "low" } },
        { signal },
      );
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      }
      const { usage } = await stream.finalMessage();
      onCost(costOf(m, usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + 0.1 * (usage.cache_read_input_tokens ?? 0), usage.output_tokens));
    } catch (e) {
      if (signal.aborted) return;
      claudeError(e);
    }
    return;
  }

  const messages = [{ role: "system", content: ask.system }, ...ask.messages];
  const local = m.provider === "ollama";
  const res = await fetch(local ? `${config.ollamaUrl}/api/chat` : ENDPOINTS[m.provider as "gemini"](), {
    method: "POST",
    headers: local ? { "content-type": "application/json" } : headers(m.provider as "gemini"),
    body: JSON.stringify(
      local
        ? { model: m.model, stream: true, think: false, keep_alive: "15m", messages, options: { num_ctx: 8192, num_predict: ask.maxTokens, temperature: 0.7 } }
        : { model: m.model, stream: true, stream_options: { include_usage: true }, messages, ...options(m, ask.maxTokens) },
    ),
    signal,
  }).catch((e) => {
    if (signal.aborted) return null;
    throw e instanceof TypeError ? new TextFailed(`Could not reach ${m.label}.`) : e;
  });
  if (!res) return;
  if (!res.ok || !res.body) await httpError(res, m);
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, cut).replace(/^data: ?/, "").trim();
      buffer = buffer.slice(cut + 1);
      if (!line.startsWith("{")) continue;
      const event = JSON.parse(line);
      const text: string | undefined = local ? event.message?.content : event.choices?.[0]?.delta?.content;
      if (text) yield text;
      if (!local && event.usage) onCost(event.usage.cost ?? costOf(m, event.usage.prompt_tokens ?? 0, event.usage.completion_tokens ?? 0));
    }
  }
}
