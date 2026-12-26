/**
 * Clicks through the whole app in a real Chrome with a fake microphone.
 * The microphone plays Flemish sentences with typical mistakes, spoken by a macOS voice.
 * The free engine runs for real. The paid ones talk to the mock services in test/mock.ts.
 *   npm run build && npm run test:e2e
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { readWav, resample, wav } from "../../server/speech/audio.ts";
import { startMock } from "../mock.ts";
import { startApp } from "../server.ts";

const out = path.join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const root = path.resolve(import.meta.dirname, "../..");

/** What the learner says. It loops, with a pause after each round. */
export function learner(text: string, name: string, silence = 2.5) {
  const raw = path.join(out, `${name}-raw.wav`);
  execFileSync("say", ["-v", "Ellen", "-r", "150", "--data-format=LEI16@48000", "-o", raw, text]);
  const { pcm, sampleRate } = readWav(readFileSync(raw));
  const speech = resample(pcm, sampleRate, 48000);
  const all = new Int16Array(speech.length + silence * 48000);
  all.set(speech, 0);
  const file = path.join(out, `${name}.wav`);
  writeFileSync(file, wav(all, 48000));
  return { file, seconds: all.length / 48000, speech: speech.length / 48000 };
}
const SAID = "Gisteren ik heb een artikel gelezen over de vertraging van de trein.";
const mic = learner(SAID, "learner");

const browser = (): Promise<Browser> => chromium.launch({
  channel: "chrome", headless: true, args: ["--autoplay-policy=user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"],
});
/** Replaces the microphone inside the page, so the test never asks macOS for the real one. */
const useVoice = (context: BrowserContext, file: string) => context.addInitScript((data) => {
  navigator.mediaDevices.getUserMedia = async () => {
    const audio = new AudioContext();
    const source = audio.createBufferSource();
    source.buffer = await audio.decodeAudioData(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
    source.loop = true;
    const stream = audio.createMediaStreamDestination();
    source.connect(stream);
    source.start();
    return stream.stream;
  };
}, readFileSync(file).toString("base64"));

const steps: string[] = [];
const step = (name: string) => {
  steps.push(name);
  console.log(`✔ ${name}`);
};
const problems: string[] = [];
function watch(page: Page) {
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
}
/** The mock has no secure address, and the app only shows pictures from secure ones. */
const withPictures = (context: BrowserContext) => context.route(/\/show\.jpg$/, (r) => r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#f4b400"/></svg>' }));
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
const phase = (page: Page, name: string, timeout = 30_000) => page.waitForSelector(`.talk.is-${name}`, { timeout });

const mock = await startMock();
const local = existsSync(path.join(root, "models/silero_vad.int8.onnx"));
const app = await startApp({
  GEMINI_BASE_URL: mock.url, OPENAI_BASE_URL: mock.url, OPENROUTER_BASE_URL: `${mock.url}/openrouter`, OPENROUTER_API_KEY: "test-openrouter",
  YOUTUBE_URL: mock.url, YTDLP_URL: `${mock.url}/ytdlp`, APPLE_PODCASTS_URL: mock.url,
  ...(local ? { MODELS_DIR: path.join(root, "models") } : { GEMINI_API_KEY: "test-gemini" }),
});
const chrome = await browser();
let failed: unknown;
try {
  await app.call("PUT", "/settings", { sources: [{ kind: "news", title: "Testkrant", feed: `${mock.url}/feed.xml`, image: null }] });
  const context = await chrome.newContext({ viewport: { width: 1200, height: 860 }, locale: "fr-BE", colorScheme: "light" });
  await useVoice(context, mic.file);
  await withPictures(context);
  // Stands in for YouTube's player. It answers the same messages as the real one, or none at all.
  let playerAnswers = false;
  await context.route("https://www.youtube-nocookie.com/**", (r) => r.fulfill({ contentType: "text/html", body: `<body style='background:#222;color:#fff'>YouTube${playerAnswers ? `<script>
    let time = 0, timer;
    addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.func === "seekTo") time = m.args[0];
      if (m.func === "playVideo") timer ??= setInterval(() => { time += 0.25; tell(); }, 250);
      if (m.event === "listening") tell();
    });
    const tell = () => parent.postMessage(JSON.stringify({ event: "infoDelivery", info: { currentTime: time } }), "*");
  </script>` : ""}</body>` }));
  const page = await context.newPage();
  watch(page);

  await page.goto(app.base);
  await page.getByText("On reprend le néerlandais ?").waitFor();
  await shot(page, "01-welcome");
  await page.getByLabel("Prénom").fill("Thomas");
  await page.getByRole("button", { name: "C'est parti" }).click();
  await page.getByRole("heading", { name: "Quel sujet pour aujourd'hui ?" }).waitFor();
  await page.getByText("Meer treinen in het weekend").waitFor();
  await shot(page, "02-home-empty");
  step("welcome and home");

  const add = page.getByLabel("Ajoutez une vidéo, un podcast, un article ou un texte");
  await add.fill("testkwartier");
  await page.getByRole("button", { name: "Chercher", exact: true }).click();
  await page.getByRole("button", { name: "Het Testkwartier" }).click();
  await page.getByText("De trein, alweer te laat!").waitFor();
  await shot(page, "02b-podcast");
  await page.getByRole("button", { name: "Annuler" }).click();
  step("a podcast found by its name");

  await add.fill("https://youtu.be/written0001?t=12");
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await page.getByRole("button", { name: "Afficher le texte" }).click();
  await page.getByText("Passer aux mots").waitFor({ timeout: 20_000 });
  await page.locator(".stamp").first().click();
  await page.waitForFunction(() => /[?&]start=9&autoplay=1/.test(document.querySelector<HTMLIFrameElement>("iframe.video")?.src ?? ""));
  await page.locator(".text [data-w]", { hasText: "vertraging" }).first().click();
  await page.getByText("le syndicat", { exact: true }).waitFor();
  await shot(page, "02c-video");
  playerAnswers = true;
  await page.reload();
  const keep = page.getByRole("button", { name: "Garder les 10 dernières secondes" });
  assert.equal(await keep.isDisabled(), true, "nothing was heard yet");
  await page.getByRole("button", { name: "Afficher le texte" }).click();
  await page.waitForTimeout(600);
  await page.locator(".stamp").first().click();
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".clip .btn")!.disabled);
  assert.doesNotMatch((await page.locator("iframe.video").getAttribute("src"))!, /start=/, "a player that answers is steered, not reloaded");
  await page.waitForTimeout(1200);
  await page.keyboard.press("s");
  await page.locator(".text mark").first().waitFor();
  await page.locator(".pane .means", { hasText: "Les syndicats demandent plus de personnel." }).waitFor();
  await shot(page, "02e-clip");
  step("what was just heard in a video is kept with one key, marked and translated");
  await page.goto(`${app.base}/#/`);
  await add.fill("https://youtu.be/blocked0001");
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await page.getByText("YouTube ne répond pas sur cet ordinateur.").waitFor();
  await page.getByPlaceholder("Collez la transcription ici").waitFor();
  await shot(page, "02d-video-blocked");
  // The next lesson starts from an empty library.
  for (const c of (await app.call("GET", "/cards")).data) await app.call("DELETE", `/cards/${c.id}`);
  for (const r of (await app.call("GET", "/resources")).data) await app.call("DELETE", `/resources/${r.id}`);
  await page.goto(`${app.base}/#/`);
  step("a YouTube link gives the video, its text and its words");

  await add.fill(`${mock.url}/article`);
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await page.getByText("Passer aux mots").waitFor({ timeout: 20_000 });
  await page.locator(".text [data-w]", { hasText: "vakbonden" }).first().click();
  await page.getByText("le syndicat", { exact: true }).waitFor();
  await page.getByText("Ben jij lid van een vakbond?").waitFor();
  await page.getByText("lid worden van een vakbond").waitFor();
  await shot(page, "03-read");
  await page.getByRole("button", { name: "Ajouter à mes mots" }).click();
  await page.getByRole("button", { name: "Ajouté" }).waitFor();
  await page.keyboard.press("Escape");
  const marked = page.locator(".text mark", { hasText: "vakbonden" }).first();
  await marked.waitFor();
  await marked.hover();
  await page.locator(".tip", { hasText: "le syndicat" }).waitFor();
  await page.locator(".pane li.lit", { hasText: "vakbond" }).waitFor();
  assert.equal(await page.locator(".pane .word-more").count(), 0, "examples stay folded");
  const pane = (await page.locator(".pane").boundingBox())!;
  const text = (await page.locator(".text").boundingBox())!;
  assert.ok(pane.x >= text.x + text.width, "the saved words stand to the right of the text");
  await shot(page, "03a-saved");
  await marked.click();
  await page.getByText("Déjà dans vos mots").waitFor();
  await page.keyboard.press("Escape");
  const height = async () => (await page.locator(".text").boundingBox())!.height;
  const before = await height();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Texte plus petit" }).click();
  assert.ok((await height()) < before * 0.8, "smaller text takes less room");
  await page.reload();
  await page.locator(".text mark").first().waitFor();
  assert.ok((await height()) < before * 0.8, "the size is remembered");
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Texte plus grand" }).click();
  step("article imported, a word looked up, saved, marked in the text and listed beside it");

  // Dragging from the middle of one word to the middle of another takes both words whole.
  const line = page.locator(".text p").first().locator("[data-w]");
  const [from, to] = [(await line.nth(1).boundingBox())!, (await line.nth(4).boundingBox())!];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.getByText("Les syndicats demandent plus de personnel.").waitFor();
  const wanted = (await Promise.all([1, 2, 3, 4].map((i) => line.nth(i).textContent()))).join(" ");
  assert.equal(await page.evaluate(() => getSelection()?.toString()), wanted, "whole words stay highlighted");
  await page.getByRole("button", { name: "Voir des exemples" }).click();
  await page.getByText("Ben jij lid van een vakbond?").waitFor();
  await shot(page, "03b-passage");
  await page.keyboard.press("Escape");
  await page.locator(".meaning").waitFor({ state: "detached" });
  step("a highlighted passage is translated");

  await page.getByText("Passer aux mots").click();
  await page.getByText("S'entraîner à voix haute").waitFor();
  assert.equal(await page.getByRole("button", { name: "Voir des exemples" }).count(), 0, "all folded at first");
  await page.locator(".word-main").first().click();
  await page.getByRole("button", { name: "Voir des exemples" }).click();
  await page.getByText("Ben jij lid van een vakbond?").waitFor();
  await page.getByText("wierf aan, wierven aan").waitFor();
  await shot(page, "04-words");
  await page.getByText("S'entraîner à voix haute").click();
  await page.getByRole("button", { name: "Répondre" }).click();
  await page.getByText("Entendu").waitFor({ timeout: 30_000 });
  await shot(page, "05-drill-wrong");
  await page.getByRole("button", { name: "Voir la réponse" }).click();
  await page.locator(".answer .back").waitFor();
  await page.getByRole("button", { name: "Suivant" }).click();
  step("spoken word exercise hears the learner");

  await page.goto(`${app.base}/#/lesson/1/talk`);
  await page.getByText("Raconter").waitFor();
  await shot(page, "06-choose");
  if (local) {
    await page.getByRole("button", { name: "Commencer à parler" }).click();
    await phase(page, "partner", 60_000);
    await page.getByRole("button", { name: "Sous-titres" }).click();
    await shot(page, "07-talk-partner");
    await phase(page, "yours");
    const started = Date.now();
    await page.waitForTimeout(mic.seconds * 1000 + 300);
    await shot(page, "08-talk-yours");
    await page.keyboard.press("Space");
    await phase(page, "thinking");
    const asked = Date.now();
    await phase(page, "partner", 60_000);
    console.log(`  local voice answered ${((Date.now() - asked) / 1000).toFixed(1)} s after a turn of ${((asked - started) / 1000).toFixed(1)} s`);
    await page.locator(".said .you").waitFor();
    console.log(`  heard: ${await page.locator(".said .you").innerText()}`);
    await page.getByRole("button", { name: "Intervenir" }).click();
    await phase(page, "yours");
    await page.getByRole("button", { name: "Comment dit-on… ?" }).click();
    await page.getByLabel("Comment dit-on… ?").fill("le syndicat");
    await page.keyboard.press("Enter");
    await page.locator(".howto .back").waitFor();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(mic.seconds * 1000);
    await page.getByRole("button", { name: "J'ai fini de parler" }).click();
    await phase(page, "partner", 60_000);
    await phase(page, "yours");
    await page.getByRole("button", { name: "Je suis bloqué" }).click();
    await phase(page, "partner", 60_000);
    await page.getByRole("button", { name: "Terminer" }).click();
    await page.getByText("À corriger en priorité").waitFor({ timeout: 60_000 });
    await shot(page, "09-feedback");
    step("free local conversation: talk, interrupt, look up a word, ask for help, corrections");

    const session = (await app.call("GET", "/sessions/1")).data;
    const mine = session.turns.filter((t: { who: string }) => t.who === "you").map((t: { text: string }) => t.text).join(" ");
    assert.match(mine, /gisteren ik heb/i, "the mistake must survive speech recognition");
    assert.ok(session.yourSeconds > mic.speech * 0.8, `counted ${session.yourSeconds} s of speech`);
    assert.ok(session.partnerSeconds > 1);
    await page.getByRole("button", { name: "Redire correctement" }).first().click();
    await page.getByText("Encore une fois.").waitFor({ timeout: 30_000 });
    step("repeating a sentence is checked");
  }

  /* ---- Paid engines against the mocks ---- */
  await app.call("PUT", "/keys", { gemini: "test-gemini", openai: "test-openai" });
  const talkWith = async (engine: string, more: object = {}) => {
    await app.call("PUT", "/settings", { engine, ...more });
    await page.goto(`${app.base}/#/`);
    await page.reload();
    await page.getByText("Parler sans support").click();
    await page.getByRole("button", { name: "Commencer à parler" }).click();
  };
  await talkWith("gemini-live");
  await phase(page, "partner");
  await phase(page, "yours");
  await page.waitForTimeout(2500);
  await page.keyboard.press("Space");
  await phase(page, "partner");
  await page.locator(".said .you").waitFor();
  await page.getByRole("button", { name: "Terminer" }).click();
  await page.getByRole("heading", { name: "Votre conversation" }).waitFor();
  await page.getByText("À corriger en priorité").waitFor({ timeout: 60_000 });
  step("Google Live conversation (mock service)");

  // A second page plays the provider, over a real WebRTC connection.
  const peerContext = await chrome.newContext();
  const peer = await peerContext.newPage();
  await peer.goto(`${mock.url}/article`);
  mock.answer = (offer, provider) => peer.evaluate(async ([sdp, who]) => {
    const pc = new RTCPeerConnection();
    const audio = new AudioContext();
    const voice = audio.createOscillator();
    const volume = audio.createGain();
    volume.gain.value = 0;
    const stream = audio.createMediaStreamDestination();
    voice.connect(volume).connect(stream);
    voice.start();
    pc.addTrack(stream.stream.getAudioTracks()[0]!, stream.stream);
    const w = window as unknown as { got: unknown[]; incoming: number };
    w.got = [];
    pc.ontrack = ({ streams, track }) => {
      const analyser = audio.createAnalyser();
      const sink = new Audio();
      sink.srcObject = streams[0] ?? new MediaStream([track]);
      sink.muted = true;
      void sink.play();
      audio.createMediaStreamSource(sink.srcObject as MediaStream).connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      setInterval(() => {
        analyser.getFloatTimeDomainData(data);
        w.incoming = Math.max(w.incoming ?? 0, ...data);
      }, 50);
    };
    pc.ondatachannel = ({ channel }) => {
      const send = (e: object) => channel.send(JSON.stringify(e));
      channel.onmessage = ({ data }) => w.got.push(JSON.parse(data));
      const begin = async () => {
        const text = "Dag! Waarover wil je praten?";
        const mine = "Gisteren heb ik een artikel gelezen over de vertraging.";
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        if (who === "openai") send({ type: "session.started", session: { id: "live_1" } });
        else send({ event_type: "interaction.connected" });
        volume.gain.value = 0.4;
        if (who === "openai") {
          send({ type: "session.output_transcript.delta", delta: text.slice(0, 10), start_ms: 0, end_ms: 500 });
          send({ type: "session.output_transcript.delta", delta: text.slice(10), start_ms: 500, end_ms: 1500 });
        } else {
          send({ event_type: "output.transcript.start", transcript_id: "a", source: "model" });
          send({ event_type: "output.transcript.delta", transcript_id: "a", transcription_type: "final", text });
          send({ event_type: "output.transcript.stop", transcript_id: "a" });
        }
        await wait(1500);
        volume.gain.value = 0;
        await wait(1500);
        if (who === "openai") {
          send({ type: "session.input_transcript.delta", delta: mine, start_ms: 3000, end_ms: 6000 });
          send({ type: "session.delegation.created", delegation: { id: "d1" } });
        } else {
          send({ event_type: "output.transcript.start", transcript_id: "b", source: "user" });
          send({ event_type: "output.transcript.delta", transcript_id: "b", transcription_type: "final", text: mine });
          send({ event_type: "output.transcript.stop", transcript_id: "b" });
        }
      };
      if (channel.readyState === "open") void begin();
      else channel.onopen = () => void begin();
    };
    await pc.setRemoteDescription({ type: "offer", sdp: sdp! });
    await pc.setLocalDescription(await pc.createAnswer());
    if (pc.iceGatheringState !== "complete") await new Promise<void>((r) => { pc.onicegatheringstatechange = () => pc.iceGatheringState === "complete" && r(); });
    return pc.localDescription!.sdp;
  }, [offer, provider] as const);

  for (const [engine, name] of [["gpt-live", "OpenAI GPT-Live"], ["gemini-duplex", "Google Duplex"]] as const) {
    await talkWith(engine);
    await phase(page, "partner", 20_000);
    await phase(page, "yours", 20_000);
    await page.locator(".said .you").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(mic.seconds * 1000);
    if (engine === "gpt-live") {
      await shot(page, "10-duplex");
      await page.getByRole("button", { name: "Je suis bloqué" }).click();
    }
    await page.getByRole("button", { name: "Terminer" }).click();
    await page.getByText("À corriger en priorité").waitFor({ timeout: 60_000 });
    const peerSaw = await peer.evaluate(() => { const w = window as unknown as { got: any[]; incoming: number }; return { got: w.got, incoming: w.incoming }; });
    assert.ok(peerSaw.incoming > 0.02, "the provider hears the microphone");
    if (engine === "gpt-live") assert.deepEqual(peerSaw.got.map((e) => e.type), ["session.thinking.append", "session.instructions.append", "session.close"]);
    else assert.equal(peerSaw.got.at(-1)?.event_type, "interaction.complete");
    const last = (await app.call("GET", "/sessions")).data[0];
    const full = (await app.call("GET", `/sessions/${last.id}`)).data;
    if (local) assert.match(full.turns.filter((t: { who: string }) => t.who === "you").map((t: { text: string }) => t.text).join(" "), /gisteren ik heb/i, "duplex: the literal words come from our own recording");
    assert.ok(full.cost > 0.001);
    step(`${name} conversation over real WebRTC (mock service)`);
  }

  /* ---- The rest ---- */
  await page.goto(`${app.base}/#/progress`);
  await page.getByText("minutes de parole").waitFor();
  await shot(page, "11-progress");
  await app.call("POST", "/cards", { kind: "mistake", front: "ik heb gegaan", back: "ik ben gegaan" });
  await page.goto(`${app.base}/#/review`);
  await page.getByRole("button", { name: /Commencer/ }).waitFor();
  await page.locator("summary").first().click();
  await shot(page, "12-review");
  await page.goto(`${app.base}/#/library`);
  const row = page.locator(".library tbody tr", { hasText: "Meer treinen in het weekend" });
  await row.waitFor();
  assert.match(await row.innerText(), /Testkrant[\s\S]*Article[\s\S]*déc\. 2026[\s\S]*1/);
  await shot(page, "14-library");
  await page.goto(`${app.base}/#/thesaurus`);
  await page.locator(".wordlist li").first().waitFor();
  assert.equal(await page.locator(".wordlist li").count(), 1, "only what he saved himself");
  await page.getByText("Montrer aussi les").click();
  await page.getByLabel("Trier par").selectOption("dutch");
  const listed = await page.locator(".wordlist strong").allInnerTexts();
  assert.deepEqual(listed, [...listed].sort((a, b) => a.localeCompare(b, "nl")));
  assert.ok(listed.length >= 5);
  await shot(page, "15-thesaurus");
  await page.getByLabel("Afficher").selectOption("irregular");
  assert.deepEqual(await page.locator(".wordlist strong").allInnerTexts(), ["aanwerven"]);
  await page.getByLabel("Afficher").selectOption("");
  await page.getByPlaceholder("Chercher un mot ou un texte").fill("syndicat");
  assert.deepEqual(await page.locator(".wordlist strong").allInnerTexts(), ["vakbond"]);
  assert.match(await page.locator(".from").first().innerText(), /Meer treinen in het weekend/);
  await page.getByLabel("Nombre de mots").fill("3");
  await page.getByRole("button", { name: "Lancer le quiz" }).click();
  for (let i = 0; i < 6 && !(await page.getByText("du premier coup").count()); i++) {
    await page.getByRole("button", { name: "Voir la réponse" }).click();
    await page.getByRole("button", { name: "Suivant" }).click();
    await page.waitForTimeout(150);
  }
  assert.match(await page.locator(".drill.end").innerText(), /3/);
  await page.getByRole("button", { name: "Terminé" }).click();
  await page.locator(".wordlist li").first().waitFor();
  step("library, thesaurus with search, filters and a random quiz");

  await page.goto(`${app.base}/#/settings`);
  await page.getByText("Clés API").waitFor();
  await page.getByLabel("Suivre une source").fill("testkwartier");
  await page.locator(".sources ~ form").getByRole("button", { name: "Ajouter" }).click();
  await page.getByRole("button", { name: "Het Testkwartier" }).click();
  await page.locator(".sources li", { hasText: "Podcast" }).waitFor();
  await shot(page, "13-settings");
  await page.goto(`${app.base}/#/`);
  const podcast = page.locator(".block", { hasText: "Het Testkwartier" });
  await podcast.locator(".story", { hasText: "Écouter" }).waitFor();
  assert.match(await page.locator(".block", { hasText: "Testkrant" }).innerText(), /dans vos supports/);
  await shot(page, "16-home");
  await podcast.locator(".story").click();
  await page.waitForURL(/lesson/);
  const opened = (await app.call("GET", "/resources")).data[0];
  assert.deepEqual([opened.kind, opened.source], ["audio", "Het Testkwartier"], "a podcast is imported as sound");
  step("a followed podcast opens as an episode from the first page");

  await page.goto(`${app.base}/#/settings`);
  await page.getByLabel("Langue de l'application").selectOption("nl");
  await page.getByRole("heading", { name: "Instellingen" }).waitFor();
  await page.getByLabel("Taal van de app").selectOption("fr");
  step("progress, review and settings");

  const phone = await chrome.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: "dark" });
  await useVoice(phone, mic.file);
  await withPictures(phone);
  const small = await phone.newPage();
  watch(small);
  for (const [route, wait, name] of [["", "Quel sujet", "m1-home"], ["lesson/1/read", "Passer aux mots", "m2-read"], ["lesson/1/words", "S'entraîner", "m3-words"], ["lesson/1/talk", "Raconter", "m4-choose"], ["session/1", "Votre conversation", "m5-feedback"], ["library", "Trier par", "m9-library"], ["thesaurus", "Quiz au hasard", "m10-thesaurus"], ["progress", "minutes de parole", "m6-progress"], ["settings", "Clés API", "m7-settings"]] as const) {
    await small.goto(`${app.base}/#/${route}`);
    await small.getByText(wait).first().waitFor();
    // A phone widens its view to fit what sticks out, so the width is compared with the real screen.
    const wide = await small.evaluate(() => document.documentElement.scrollWidth) - 390;
    assert.ok(wide <= 0, `${name} scrolls sideways by ${wide}px`);
    await small.waitForTimeout(250);
    await shot(small, name);
  }
  await app.call("PUT", "/settings", { engine: local ? "local" : "gemini-live", captions: true });
  await small.goto(`${app.base}/#/lesson/1/talk`);
  await small.reload();
  await small.getByRole("button", { name: "Commencer à parler" }).click();
  await phase(small, "yours", 60_000);
  await small.waitForTimeout(2500);
  await small.screenshot({ path: path.join(out, "m8-talk.png") });
  step("phone layout, dark");

  const real = problems.filter((p) => !/favicon/.test(p));
  assert.deepEqual(real, [], "no errors in the browser console");
} catch (e) {
  failed = e;
  for (const [i, p] of chrome.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: path.join(out, `failure-${i}.png`) }).catch(() => {});
  console.error(e, "\nBrowser problems:", problems, "\nServer:", app.output().slice(-1500));
} finally {
  await chrome.close();
  await app.stop();
  await mock.close();
}
console.log(failed ? "\nFAILED" : `\n${steps.length} steps passed. Screenshots are in test/e2e/out.`);
process.exit(failed ? 1 : 0);
