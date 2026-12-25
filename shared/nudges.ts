/** What the learner's help buttons tell the partner. Sent as instructions, never shown. */
export const NUDGES = {
  repeat: "Herhaal je laatste vraag met andere, eenvoudigere woorden.",
  slower: "Zeg je laatste zin nog eens, trager en duidelijker. Spreek vanaf nu trager.",
  unstick: "Hij zit vast. Geef hem het begin van een zin die hij kan afmaken, of stel een eenvoudigere vraag over hetzelfde.",
} as const;
export type Nudge = keyof typeof NUDGES;
