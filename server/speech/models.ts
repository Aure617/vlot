import path from "node:path";

/** Speech models that run on the machine itself. Everything is downloaded once by scripts/setup-local.ts. */
export interface ModelFile {
  id: string;
  label: string;
  url: string;
  bytes: number;
  sha256: string;
  /** File that exists once the model is ready to use, relative to the models folder. */
  ready: string;
  archive: boolean;
}

const RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download";

export const MODEL_FILES: ModelFile[] = [
  {
    id: "vad",
    label: "Pause detection",
    url: `${RELEASES}/asr-models/silero_vad.int8.onnx`,
    bytes: 212_860,
    sha256: "c36d490aff5ab924ca6c7aeec4d8f6bd3d22db6fa17611b9c5b17eae58ac3a20",
    ready: "silero_vad.int8.onnx",
    archive: false,
  },
  {
    id: "native",
    label: "Fast recognition for native speakers and single words (Parakeet v3)",
    url: `${RELEASES}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2`,
    bytes: 488_343_609,
    sha256: "daf34ca320386195087cf4a8fe1080b50cc3da2a5648a6a06291f69be5ca18e8",
    ready: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/tokens.txt",
    archive: true,
  },
  {
    id: "learner",
    label: "Recognition for learners (Whisper turbo, set to Dutch)",
    url: `${RELEASES}/asr-models/sherpa-onnx-whisper-turbo.tar.bz2`,
    bytes: 563_790_207,
    sha256: "b11acbbcd660b44a8e0df33724feb5aaa709cf65668f2823d59f656312544f22",
    ready: "sherpa-onnx-whisper-turbo/turbo-tokens.txt",
    archive: true,
  },
  {
    id: "tts",
    label: "Flemish voice (Nathalie)",
    url: `${RELEASES}/tts-models/vits-piper-nl_BE-nathalie-medium.tar.bz2`,
    bytes: 67_226_472,
    sha256: "c7484313abea395243e872196bc75181c07aad8120b8a61e0f6f4b3863b6a7c8",
    ready: "vits-piper-nl_BE-nathalie-medium/tokens.txt",
    archive: true,
  },
];

export function modelPaths(dir: string) {
  const native = path.join(dir, "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8");
  const learner = path.join(dir, "sherpa-onnx-whisper-turbo");
  const tts = path.join(dir, "vits-piper-nl_BE-nathalie-medium");
  return {
    vad: path.join(dir, "silero_vad.int8.onnx"),
    native: {
      encoder: path.join(native, "encoder.int8.onnx"),
      decoder: path.join(native, "decoder.int8.onnx"),
      joiner: path.join(native, "joiner.int8.onnx"),
      tokens: path.join(native, "tokens.txt"),
    },
    learner: {
      encoder: path.join(learner, "turbo-encoder.int8.onnx"),
      decoder: path.join(learner, "turbo-decoder.int8.onnx"),
      tokens: path.join(learner, "turbo-tokens.txt"),
    },
    tts: {
      model: path.join(tts, "nl_BE-nathalie-medium.onnx"),
      tokens: path.join(tts, "tokens.txt"),
      dataDir: path.join(tts, "espeak-ng-data"),
    },
  };
}
