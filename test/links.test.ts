/** Videos and podcasts, from the links people really paste. */
import assert from "node:assert/strict";
import { existsSync, utimesSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { fakeYtDlp } from "./fake-yt-dlp.ts";
import { startMock, type Mock } from "./mock.ts";
import { startApp, type App } from "./server.ts";

let mock: Mock;
let app: App;
before(async () => {
  mock = await startMock();
  app = await startApp({ GEMINI_BASE_URL: mock.url, OPENROUTER_BASE_URL: `${mock.url}/openrouter`, YOUTUBE_URL: mock.url, YTDLP_URL: `${mock.url}/ytdlp`, APPLE_PODCASTS_URL: mock.url, SPOTIFY_URL: `${mock.url}/spotify` });
  await app.call("PUT", "/keys", { gemini: "test-gemini", openrouter: "test-openrouter" });
});
after(async () => {
  await app.stop();
  await mock.close();
});

const video = async (link: string) => {
  const { data } = await app.call("POST", "/resources", { url: link });
  return app.until(`/resources/${data.id}`, (r) => r.status === "ready" || r.status === "error");
};
test("a YouTube link is enough: captions by a person come first", async () => {
  mock.badSum = true;
  assert.equal((await video("https://youtu.be/written0001")).error, "yt-tool", "a tool that does not match its checksum never runs");
  assert.ok(!existsSync(path.join(app.dataDir, "tools/yt-dlp")));
  mock.badSum = false;
  const r = await video("https://youtu.be/written0001?si=abc&t=30");
  assert.equal(r.status, "ready", r.error);
  assert.equal(r.kind, "youtube");
  assert.equal(r.title, "Met ondertitels");
  assert.equal(r.source, "YouTube, Testzender");
  assert.equal(r.text, "Dag allemaal, vandaag praten we over de trein. Want die heeft weer eens vertraging gehad. De reizigers zijn het echt beu, zeggen ze.");
  assert.equal(r.segments[0].start, 9, "a click in the text can start the video there");
  assert.equal(r.cards.length, 4);
  assert.equal((await app.call("POST", "/resources", { url: "https://www.youtube.com/watch?v=written0001&list=PL1" })).data.id, r.id, "the same video is not imported twice");
});

test("a video without written captions uses the automatic ones, or its sound", async () => {
  const automatic = await video("https://www.youtube.com/watch?v=automatic01");
  assert.match(automatic.text, /^dag allemaal vandaag praten we over de trein want die/);
  const heard = await video("https://www.youtube.com/shorts/nowords0001");
  assert.equal(heard.status, "ready", heard.error);
  assert.equal(heard.segments.length, 2);
  assert.match(heard.text, /vertraging van de trein/);
  assert.equal(heard.hasMedia, false, "the sound of a video is not kept");
});

test("a video that cannot be used says why, and the transcript can still be pasted", async () => {
  assert.equal((await video("https://youtu.be/private0001")).error, "yt-closed");
  assert.equal((await video("https://youtu.be/blocked0001")).error, "yt-blocked");
  assert.equal((await video("https://youtu.be/robots00001")).error, "yt-busy", "a refusal that is only a warning is still explained");
  assert.equal((await app.call("POST", "/resources", { url: "https://www.youtube.com/@vrtnws" })).data.error, "yt-not-video");
  const english = await video("https://youtu.be/english0001");
  assert.equal(english.error, "yt-not-dutch", "an automatic translation is not what is said");
  await app.call("POST", `/resources/${english.id}/transcript`, { text: "0:00\nDag allemaal, vandaag praten we over de trein.\n0:09\nWant die heeft weer eens vertraging gehad.\n0:18\nDe reizigers zijn het echt beu, zeggen ze, en ze vragen betere informatie op het perron van de NMBS." });
  assert.equal((await app.until(`/resources/${english.id}`, (r) => r.status !== "preparing")).status, "ready");
});

test("when YouTube changes, the app fetches the newest tool and tries again", async () => {
  mock.ytDlp = fakeYtDlp("new");
  const broken = await video("https://youtu.be/changed0001");
  assert.equal(broken.error, "yt-failed", "a tool checked minutes ago is not fetched again");
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
  utimesSync(path.join(app.dataDir, "tools/yt-dlp"), twoHoursAgo, twoHoursAgo);
  await app.call("POST", `/resources/${broken.id}/retry`);
  const fixed = await app.until(`/resources/${broken.id}`, (r) => r.status === "ready" || r.status === "error");
  assert.equal(fixed.status, "ready", fixed.error);
});

test("podcasts are found by name, by Apple link and by Spotify link", async () => {
  const find = async (q: string) => (await app.call("GET", `/podcast?q=${encodeURIComponent(q)}`)).data as any;
  const byName = await find("testkwartier");
  assert.deepEqual(byName, { kind: "shows", shows: [{ title: "Het Testkwartier", author: "Testkrant", feed: `${mock.url}/podcast.xml`, image: null }] });
  assert.equal((await find(`${mock.url}/podcast.xml`)).episodes[0].title, "De trein, alweer te laat!");
  assert.equal((await find("bestaat niet")).error, "no-podcast");
  assert.equal((await find("https://podcasts.apple.com/be/podcast/het-testkwartier/id77")).kind, "show");
  const episode = await find("https://podcasts.apple.com/be/podcast/de-trein/id77?i=1001");
  assert.equal(episode.episode.url, `${mock.url}/episode.wav`);
  assert.equal((await find("https://podcasts.apple.com/be/podcast/de-trein/id77?i=5")).kind, "show", "an old episode falls back to the list");
  assert.equal((await find("https://open.spotify.com/show/abc123?si=x")).kind, "show");
  assert.equal((await find("https://open.spotify.com/intl-fr/episode/abc123")).episode.title, "De trein, alweer te laat!", "punctuation may differ");
  assert.equal((await find("https://open.spotify.com/episode/exclusive1")).error, "spotify-only");
  const { data } = await app.call("POST", "/resources", { audio: episode.episode.url, title: episode.episode.title, source: episode.show });
  const r = await app.until(`/resources/${data.id}`, (x) => x.status === "ready" || x.status === "error");
  assert.equal(r.status, "ready", r.error);
  assert.equal(r.hasMedia, true);
});

test("a site, a podcast or a channel is followed from whatever link he pastes", async () => {
  await app.call("PUT", "/settings", { sources: [] });
  const follow = async (query: string) => (await app.call("POST", "/sources", { query })).data as any;
  const last = async (query: string) => (await follow(query)).status.settings.sources.at(-1);
  assert.deepEqual(await last(`${mock.url}/site`), { kind: "news", title: "Testkrant", feed: `${mock.url}/feed.xml?a=1&b=2`, image: null });
  const podcast = { kind: "podcast", title: "Het Testkwartier", feed: `${mock.url}/podcast.xml`, image: `${mock.url.replace("http:", "https:")}/show.jpg` };
  assert.deepEqual(await last("https://podcasts.apple.com/be/podcast/het-testkwartier/id77?l=fr-FR"), podcast);
  for (const same of [`${mock.url}/podcast.xml`, "https://podcasts.apple.com/be/podcast/x/id77?i=1001", "https://open.spotify.com/show/abc123"]) assert.equal((await follow(same)).status.settings.sources.length, 2, `${same} is the same podcast`);
  assert.equal((await follow("testkwartier")).shows.length, 1, "a name brings a choice");
  const channel = { kind: "youtube", title: "Testzender", feed: `${mock.url}/feeds/videos.xml?channel_id=UCtestzender`, image: "https://yt3.example/face.jpg" };
  assert.deepEqual(await last("https://www.youtube.com/@testzender"), channel);
  assert.equal((await follow("https://www.youtube.com/channel/UCtestzender/videos")).status.settings.sources.length, 3);
  assert.equal((await follow(`${mock.url}/article`)).error, "not-a-source");
  assert.equal((await follow("https://www.youtube.com/channel/UCunknown")).error, "yt-blocked");

  const news = async (feed: string) => (await app.call("GET", `/news?feed=${encodeURIComponent(feed)}`)).data;
  const [episode] = (await news(podcast.feed)).items;
  assert.deepEqual([episode.audio, episode.duration], [`${mock.url}/episode.wav`, "250"], "an episode is its sound, not its web page");
  const { items } = await news(channel.feed);
  assert.deepEqual(items.map((i: any) => [i.title, i.url, i.image]), [["Met ondertitels", "https://www.youtube.com/watch?v=written0001", "https://i.ytimg.com/vi/written0001/hq.jpg"]], "shorts are left out");
  const left = (await app.call("DELETE", "/sources", { feed: podcast.feed })).data.settings.sources;
  assert.deepEqual(left.map((s: any) => s.kind), ["news", "youtube"]);
});

test("a transcript pasted from YouTube keeps its times", async () => {
  const { data } = await app.call("POST", "/resources", { url: "https://youtu.be/blocked0001" });
  await app.until(`/resources/${data.id}`, (r) => r.status === "error");
  const text = Array.from({ length: 8 }, (_, i) => `0:${String(i * 7).padStart(2, "0")}\nDit is zin nummer ${i} van de video.`).join("\n");
  await app.call("POST", `/resources/${data.id}/transcript`, { text });
  const r = await app.until(`/resources/${data.id}`, (x) => x.status === "ready");
  assert.deepEqual([r.segments[0].start, r.segments[1].start], [0, 14]);
  assert.doesNotMatch(r.text, /\d:\d\d/);
});
