# Vlot

Vlot gets someone speaking Dutch again. He reads an article, watches a video or listens to a podcast, practises its words aloud, then talks about it with Nathalie, an AI partner from Ghent. Afterwards he sees his mistakes, repeats the corrected sentences aloud, and the ones he missed come back later.

He picks his own material: a link to an article, a YouTube video, an Apple Podcasts or Spotify episode, the name of a podcast, pasted text, an audio or video file, or something new from the news sites, podcasts and YouTube channels he follows.

What he saves stays marked in the text and goes into a searchable thesaurus with its article (de or het), its verb forms and its sources, ready for a random quiz. While listening, one key keeps the last few seconds.

## Start on a Mac

Open the Terminal app, paste this line and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/Aure617/vlot/main/install.sh | bash
```

It puts Vlot in a `Vlot` folder in the home folder and starts it. The browser opens; set up one of the voices below in **Réglages**. Next time, double-click `Start.command` in that folder.

**To update**, close Vlot and run the same line again. Lessons, keys and speech models are kept.

The starter installs Node.js inside the folder if the Mac doesn't have it. Without the Terminal: download the ZIP from GitHub and double-click `Start.command`. macOS blocks it the first time; choose "Open Anyway" in System Settings, Privacy & Security.

The guide for the learner, in French, is [docs/GUIDE.md](docs/GUIDE.md).

## Which voice

| | What it needs | Cost for 15 min a day | Good to know |
|---|---|---|---|
| **On this Mac** | Two installs from Settings, 16 GB of memory | Free | Flemish voice, private. Replies start after roughly 3 to 5 seconds. |
| **On this Mac + OpenRouter key** | Speech install and a key | Cents a month | Same voice, with a stronger model for lessons and corrections. **Best value on paper**; not yet tried with a real key. |
| **Google Live** | One Google key | About $6 a month | Simplest to set up. He decides when his turn is over. |
| **OpenAI GPT-Live** | OpenAI key | About $23 a month | Full duplex. OpenAI doesn't list Dutch voices. |
| **Google Duplex** | Google key | About $41 a month | Full duplex, but Google optimised it for English. |

The Google Live figure assumes Nathalie speaks a little under half of the time. The app stops a conversation after 30 minutes and allows 60 paid minutes a day; both limits are in `.env`.

### Text models

Lessons and corrections cost cents a month with any of these, so quality in Dutch matters more than price. The app takes the first one that has a key:

1. **DeepSeek V4.1 Flash** through OpenRouter: cheapest, and the best of these on the EuroEval Dutch leaderboard. The app only allows hosts that don't train on the text.
2. **Claude Haiku 5.5**: $0.10 in and $0.50 out per million tokens, the same price at every provider.
3. **Gemini 3.5 Flash-Lite**, then **GPT-6 Luna**.
4. **Gemma 4** through Ollama: free, on the Mac. The app picks the size that fits the memory.

Prices were read on 25 December 2026: [Google](https://aistudio.google.com/docs/pricing), [OpenAI](https://developers.openai.com/api/docs/pricing), [EuroEval Dutch](https://euroeval.com/leaderboards/Monolingual/dutch/).

Google's free API tier can't be used here: its [terms](https://ai.google.dev/gemini-api/terms) require the paid tier for apps offered to people in the European Economic Area. Trying the voices yourself in AI Studio is free, and [docs/KIT-GRATUIT.md](docs/KIT-GRATUIT.md) explains how to compare them.

## Check that everything works

```bash
npm run check
```

This only looks at the setup. To make one real call to each service that has a key (a few cents at most):

```bash
npm run check -- --live
```

## Put it online

Needed only for use on a phone or away from the Mac. The microphone requires HTTPS, so put the container behind a host that provides it.

```bash
docker build -t vlot . && docker run -p 4400:4400 -v vlot:/data -e APP_PASSWORD=choose-one -e GEMINI_API_KEY=... vlot
```

The app refuses to start without `APP_PASSWORD` when other devices can reach it. All settings are in [.env.example](.env.example).

## Privacy

- His recordings stay on the computer that runs the app and are deleted after 14 days. Nathalie is not recorded.
- With an online voice, his speech goes to Google or OpenAI. With an online text model, the transcript and the passages he translates go to that provider.
- Vlot fetches the news of the sources he follows directly from those sites. The browser loads their pictures without saying where it came from.
- The name of a podcast he searches for goes to Apple's podcast directory. YouTube links go to YouTube.
- Keys are stored in `data/keys.json`, readable only by the user, and are never sent to the browser.
- To back up or move everything, copy the `data` folder.

## For developers

Node 24 runs the TypeScript directly. `npm run dev` starts the server, `npm run dev:web` the interface with live reload.

| Folder | Contents |
|---|---|
| `server/import` | Articles, followed sources, videos, podcasts, audio files |
| `server/lesson` | Lesson preparation, Dutch grammar tables, Nathalie's instructions, corrections, spaced repetition |
| `server/speech` | Local and online speech recognition and voices |
| `server/voice` | The four conversation engines and the session around them |
| `web/src` | The interface, in French, English and Dutch |

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run build && npm run test:e2e
```

`npm test` runs the app against stand-ins for the paid services that reject anything outside their documented format. The browser test needs Chrome and a Mac with the "Ellen" voice; it speaks Flemish sentences with mistakes into the app and checks what comes back.

**How speech is recognised.** Whisper turbo listens to the learner with its language fixed to Dutch, because models that guess the language write a foreign accent down as English or French. Before that, the app removes low rumble and evens out the volume. Parakeet, which is much faster, handles podcasts and gives spoken words a first hearing.

**How videos are read.** YouTube has no official way to get the text of a video, and its terms restrict automated access. The app uses [yt-dlp](https://github.com/yt-dlp/yt-dlp), which it downloads from the official releases when the first video is added, checks against the published checksum, and renews when YouTube changes. Dutch captions written by a person come first, then the app's own transcription of the sound, then YouTube's automatic captions. The sound is deleted straight after. YouTube often refuses servers, so videos work best on a computer at home; pasting the transcript always works.

**How "de" or "het" and verb forms are decided.** From tables and spelling rules in `server/lesson/grammar.ts`, because small models get these wrong. When the rules don't settle a noun, the app looks at the article in the text itself, and only then at the model's answer. A verb that isn't in the table of irregular verbs is shown as regular.

**How the app knows the time in a YouTube video.** It exchanges plain messages with YouTube's own player, so no YouTube script runs inside the app.

**How corrections work.** The model only rewrites his sentences with the smallest possible changes. Plain code compares the two versions, drops rewrites that go too far, and explains the most common rules itself (verb position, de/het, hebben/zijn, prepositions). In our tests this made even the small local model usable, where asking it to list and explain mistakes did not.
