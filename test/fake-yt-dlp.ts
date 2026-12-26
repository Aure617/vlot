/** A stand-in for yt-dlp: same options, same files, no YouTube. Written as the program the app would download. */
export const fakeYtDlp = (version: "old" | "new") => Buffer.from(`#!${process.execPath}
const fs = require("node:fs");
const version = ${JSON.stringify(version)};
const args = process.argv.slice(2);
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const stop = (message) => { console.error("ERROR: " + message); process.exit(1); };
if (!args.includes("--ignore-config") || !/^node:\\//.test(after("--js-runtimes") ?? "")) stop("missing options");

const formats = [{ ext: "json3", url: "https://example.invalid" }];
const videos = {
  written0001: { title: "Met ondertitels", channel: "Testzender", duration: 60, language: "nl", subtitles: { live_chat: [], en: formats, nl: formats, "nl-BE": formats }, automatic_captions: { "nl-orig": formats, nl: formats, fr: formats } },
  automatic01: { title: "Zonder ondertitels", channel: "Testzender", duration: 60, language: "nl", subtitles: {}, automatic_captions: { "nl-orig": formats, nl: formats, fr: formats } },
  english0001: { title: "In English", channel: "Test", duration: 60, language: "en", subtitles: { en: formats }, automatic_captions: { "en-orig": formats, en: formats, nl: formats } },
  nowords0001: { title: "Alleen geluid", channel: "Testzender", duration: 250, language: null, subtitles: {}, automatic_captions: {} },
};
videos.changed0001 = videos.written0001;

const info = after("--load-info-json");
if (!info) {
  if (!args.includes("-J")) stop("nothing to do");
  if (args.at(-1) === "https://www.youtube.com/@testzender" && args.includes("--flat-playlist")) {
    console.log(JSON.stringify({ _type: "playlist", channel_id: "UCtestzender", channel: "Testzender", thumbnails: [{ id: "banner", url: "https://yt3.example/banner.jpg", width: 1060, height: 175 }, { id: "avatar_uncropped", url: "https://yt3.example/face.jpg" }] }));
    process.exit(0);
  }
  const id = /^https:\\/\\/www\\.youtube\\.com\\/watch\\?v=([\\w-]+)$/.exec(args.at(-1))?.[1];
  if (args.at(-2) !== "--") stop("the link must come after --");
  if (id === "private0001") stop("[youtube] private0001: Private video. Sign in if you've been granted access to this video");
  if (id === "blocked0001") stop("[youtube] blocked0001: Unable to download webpage: Failed to establish a new connection: [Errno 9] Bad file descriptor");
  if (id === "changed0001" && version === "old") stop("[youtube] changed0001: Signature extraction failed: Some formats may be missing");
  if (id === "robots00001") {
    console.error("WARNING: [youtube] Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.\\nWARNING: No video formats found!");
    console.log(JSON.stringify({ id, title: "Geweigerd", formats: [], subtitles: {}, automatic_captions: {} }));
    process.exit(0);
  }
  if (!videos[id]) stop("[youtube] " + id + ": Video unavailable");
  console.log(JSON.stringify({ id, formats: [{ format_id: "140" }], ...videos[id] }));
} else {
  const video = JSON.parse(fs.readFileSync(info, "utf8"));
  const out = (extension) => after("-o").replace("%(ext)s", extension);
  if (args.includes("--skip-download")) {
    const automatic = args.includes("--write-auto-subs");
    const code = after("--sub-langs");
    if (!(automatic ? video.automatic_captions : video.subtitles)[code]) stop("There are no subtitles for the requested languages");
    if (after("--sub-format") !== "json3") stop("unexpected format");
    const lines = automatic
      ? ["dag allemaal vandaag praten we over de trein", "\\n", "want die heeft weer eens vertraging gehad", "en de reizigers zijn het echt beu zeggen ze"]
      : ["[Muziek]", "- Dag allemaal, vandaag praten we over de trein.", "Want die heeft weer eens vertraging gehad.", "De reizigers zijn het echt beu, zeggen ze."];
    fs.writeFileSync(out(code + ".json3"), JSON.stringify({ events: lines.map((utf8, i) => ({ tStartMs: i * 9000, dDurationMs: 12000, segs: [{ utf8 }] })) }));
  } else {
    // A WAV file with a hum. The speech service in the tests always hears the same sentence.
    const samples = 250 * 16000;
    const wav = Buffer.alloc(44 + samples * 2);
    wav.write("RIFF", 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(Math.sin(i / 18) * 5000), 44 + i * 2);
    fs.writeFileSync(out("wav"), wav);
  }
}
`);
