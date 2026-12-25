/** Starts a real copy of the app against the mock services, with its own empty data folder. */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { ServerMessage } from "../shared/types.ts";

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => resolve(port));
  });
});

export async function startApp(env: Record<string, string> = {}) {
  const port = await freePort();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "vlot-test-"));
  const root = path.resolve(import.meta.dirname, "..");
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/index.ts"], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, VLOT_IGNORE_ENV_FILE: "1", VLOT_ALLOW_PRIVATE_IMPORTS: "1", PORT: String(port), DATA_DIR: dataDir, MODELS_DIR: "/nonexistent", OLLAMA_URL: "http://127.0.0.1:9", ...env },
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const base = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 100 || child.exitCode !== null) throw new Error(`The app did not start:\n${output}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const call = async (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}/api${p}`, { method, headers: { "x-vlot": "1", ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch { /* audio or text */ }
    return { status: res.status, data, headers: res.headers };
  };
  const until = async (p: string, done: (d: any) => boolean, ms = 15_000) => {
    for (const end = Date.now() + ms; ; ) {
      const { data } = await call("GET", p);
      if (done(data)) return data;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${p}: ${JSON.stringify(data).slice(0, 400)}\n${output}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  /** Opens a conversation the way the browser does. */
  const talk = async (session: number, origin = base) => {
    const ws = new WebSocket(`ws://localhost:${port}/api/talk?session=${session}`, { headers: { origin } });
    ws.binaryType = "arraybuffer";
    const seen: ServerMessage[] = [];
    let audio = 0;
    const waiting: { test: (m: ServerMessage) => boolean; done: (m: ServerMessage) => void }[] = [];
    ws.on("message", (data, binary) => {
      if (binary) return void (audio += (data as ArrayBuffer).byteLength / 2);
      const m = JSON.parse(data.toString()) as ServerMessage;
      seen.push(m);
      for (const w of [...waiting]) if (w.test(m)) { waiting.splice(waiting.indexOf(w), 1); w.done(m); }
    });
    await new Promise<void>((ok, no) => {
      ws.once("open", ok);
      ws.once("error", no);
    });
    return {
      ws, seen, audio: () => audio,
      send: (m: object) => ws.send(JSON.stringify(m)),
      mic: (pcm: Int16Array) => ws.send(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)),
      next: (test: (m: ServerMessage) => boolean, ms = 10_000) => new Promise<ServerMessage>((done, no) => {
        const timer = setTimeout(() => no(new Error(`Nothing matched. Seen: ${JSON.stringify(seen).slice(-600)}\n${output}`)), ms);
        waiting.push({ test, done: (m) => { clearTimeout(timer); done(m); } });
      }),
    };
  };
  return {
    base, port, dataDir, call, until, talk, output: () => output,
    stop: async () => {
      const gone = new Promise((r) => child.once("exit", r));
      child.kill("SIGTERM");
      await gone;
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
export type App = Awaited<ReturnType<typeof startApp>>;
