/** The same installation as the button in Settings, for the terminal. Add --speech-only to skip the language model. */
import { localSpeechReady } from "../server/speech/local.ts";
import { installModel, installSpeech } from "../server/setup.ts";

const progress = () => {
  let shown = -1;
  return (percent: number) => {
    if (percent < shown + 10 && percent !== 100) return;
    shown = percent;
    console.log(`     ${percent}%`);
  };
};

try {
  console.log("\n1. Speech recognition and Flemish voice (about 1.1 GB)");
  if (!localSpeechReady()) await installSpeech(progress());
  console.log("   Installed.");
  if (!process.argv.includes("--speech-only")) {
    console.log("\n2. Language model");
    console.log(`   Using ${await installModel(progress())}.`);
  }
  console.log("\nReady.\n");
} catch (e) {
  const message = e instanceof Error ? e.message : String(e);
  console.error(`\n   ${message}`);
  if (message.includes("not running")) console.error("   Install it from https://ollama.com/download, open it, then run this again.");
  process.exit(1);
}
