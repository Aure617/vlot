import assert from "node:assert/strict";
import { test } from "node:test";
import { clause, fixes, lines, rank, rule } from "../server/lesson/correct.ts";
import { honest, mentioned } from "../server/lesson/feedback.ts";

const kind = (a: string, b: string) => rule(a, b, "fr")?.kind ?? null;

test("recognises the usual mistakes and explains them without a model", () => {
  assert.equal(kind("Gisteren ik heb een artikel gelezen", "Gisteren heb ik een artikel gelezen"), "word-order");
  assert.equal(kind("Vorige week ik heb naar Brussel gegaan", "Vorige week ben ik naar Brussel gegaan"), "word-order");
  assert.equal(kind("Ik denk dat het is een goed idee", "Ik denk dat het een goed idee is"), "word-order");
  assert.equal(kind("Als ik heb tijd, ik neem de fiets", "Als ik tijd heb, neem ik de fiets"), "word-order");
  assert.equal(kind("Omdat het was te duur, wij hebben het niet gekocht", "Omdat het te duur was, hebben wij het niet gekocht"), "word-order");
  assert.equal(kind("Zij heeft in Brussel gebleven", "Zij is in Brussel gebleven"), "verb");
  assert.equal(kind("Ik wacht voor de bus", "Ik wacht op de bus"), "preposition");
  assert.match(rule("maar het prijs is te hoog", "maar de prijs is te hoog", "fr")!.why, /« prijs » est un mot en « de »/);
  assert.match(rule("Ik heb deze boek gelezen", "Ik heb dit boek gelezen", "en")!.why, /“boek” is a “het” word/);
  assert.match(rule("dat het is goed", "dat het goed is", "fr")!.why, /Après « dat »/);
});

test("stays silent when it does not know the rule", () => {
  assert.equal(kind("De kinderen speelt in de tuin", "De kinderen spelen in de tuin"), null);
  assert.equal(kind("Ik wil graag leren beter spreken", "Ik wil graag beter leren spreken"), null);
  assert.equal(kind("het hangt af van het weer eigenlijk", "het hangt eigenlijk af van het weer"), null);
});

test("keeps only the part that changed", () => {
  assert.deepEqual(clause("Ik neem de trein elke dag, maar het prijs is te hoog.", "Ik neem de trein elke dag, maar de prijs is te hoog."), ["het prijs is te hoog", "de prijs is te hoog"]);
  assert.deepEqual(clause("Ik kom graag maar ik heb naar huis gegaan want het was laat.", "Ik kom graag maar ik ben naar huis gegaan want het was laat."), ["ik heb naar huis gegaan", "ik ben naar huis gegaan"]);
  assert.deepEqual(clause("Als ik heb tijd, ik neem de fiets.", "Als ik tijd heb, neem ik de fiets."), ["Als ik heb tijd, ik neem de fiets", "Als ik tijd heb, neem ik de fiets"]);
});

test("ignores rewrites that are not corrections", () => {
  const said = ["Euh ja, ik ik ga morgen naar Gent.", "De trein is weer te laat vandaag.", "Ik wacht voor de bus."].map((text, i) => ({ turnId: `t${i}`, text }));
  const list = fixes(said, [
    { n: 1, corrected: "Ik ga morgen naar Gent." }, { n: 2, corrected: "Vandaag heeft het openbaar vervoer opnieuw vertraging opgelopen." },
    { n: 3, corrected: "Ik wacht op de bus." }, { n: 7, corrected: "Bestaat niet." },
  ], "fr");
  assert.deepEqual(list.map((f) => f.better), ["Ik wacht op de bus"]);
});

test("long conversations are cut to the sentences that hold the most", () => {
  const turns = [{ id: "a", who: "you" as const, text: "Ja. Ik ga morgen naar de markt in Gent. Goed zo. Mijn broer komt ook mee naar de markt morgen." }, { id: "b", who: "partner" as const, text: "Wat leuk dat jullie samen gaan!" }];
  assert.equal(lines(turns, 10).length, 2);
  assert.equal(lines(turns, 1)[0]!.text, "Mijn broer komt ook mee naar de markt morgen.");
});

test("habits come before slips", () => {
  assert.deepEqual(rank([{ kind: "article" }, { kind: "verb" }, { kind: "article" }, { kind: "article" }]).map((m) => m.kind), ["article", "article", "article", "verb"]);
});

test("told points are recognised by their own words", () => {
  const point = "De vakbonden vragen ook meer personeel.";
  assert.ok(mentioned(point, "ja de vakbonden zijn blij maar zij vragen meer personeel"));
  assert.ok(!mentioned("De nieuwe dienstregeling start op tien januari.", "ik heb een artikel gelezen over de treinen"));
});

test("praise may only quote what he said", () => {
  const spoken = "Gisteren heb ik een artikel gelezen. Er is veel vertraging.";
  assert.ok(honest("Vous avez bien utilisé « vertraging » et 'heb ik een artikel gelezen'.", spoken));
  assert.equal(honest("Vous avez bien utilisé 'ik ben akkoord'.", spoken), "");
  assert.ok(honest("C'est clair et l'ordre des mots est bon.", spoken), "an apostrophe is not a quote");
});
