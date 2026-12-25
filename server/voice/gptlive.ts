/** OpenAI's GPT-Live: full duplex, connected straight to the browser over WebRTC. */
import { apiKey, config } from "../config.ts";
import { ProviderError } from "./gemini.ts";
import type { Engine, EngineOptions } from "./engine.ts";

export class GptLive implements Engine {
  #o: EngineOptions;
  constructor(o: EngineOptions) {
    this.#o = o;
  }
  async start() {}
  async offer(sdp: string) {
    let res: Response;
    try {
      res = await fetch(`${config.openaiUrl}/v1/live/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey("openai")}` },
        body: JSON.stringify({
          session: {
            model: "gpt-live-1.2",
            instructions: `${this.#o.prompt}\n\nBeantwoord alles zelf. Geef nooit werk door aan een achterliggend systeem.`,
            // Gives a hesitant speaker more time before the partner answers.
            speech_eagerness: this.#o.patience >= 1.5 ? "low" : "medium",
            audio: { output: { voice: this.#o.voice || "marin" } },
            delegation: { type: "client" },
            input: [{ type: "message", role: "developer", content: [{ type: "input_text", text: "Begroet hem nu meteen in het Belgisch-Nederlands en stel je eerste vraag. Zwijg daarna en luister." }] }],
          },
          transport: { type: "webrtc", sdp },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ProviderError("network", "Could not reach OpenAI.");
    }
    if (!res.ok) {
      const text = (await res.text().catch(() => "")).slice(0, 400);
      if (res.status === 401 || res.status === 403) throw new ProviderError("key", `OpenAI refused the key. ${text}`);
      if (res.status === 429) throw new ProviderError("limit", `OpenAI says the limit is reached. ${text}`);
      throw new ProviderError("provider", `OpenAI answered ${res.status}. ${text}`);
    }
    const body = (await res.json()) as { transport?: { sdp?: string } };
    if (!body.transport?.sdp) throw new ProviderError("provider", "OpenAI sent no connection answer.");
    return body.transport.sdp;
  }
  audio() {}
  turnStart() {}
  turnEnd() {}
  nudge() {}
  async stop() {}
}
