import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, judge, locate, similarity, usesTerm } from "../server/lesson/match.ts";

test("finds studied words in their inflected forms", () => {
  const yes: [string, string][] = [
    ["aanwerven", "Ze werven dit jaar 800 mensen aan"],
    ["aanwerven", "Er worden veel bestuurders aangeworven"],
    ["aanwerven", "Ze proberen mensen aan te werven"],
    ["de staking", "Er waren twee stakingen vorige week"],
    ["schrappen", "De NMBS schrapt veel treinen"],
    ["het tekort", "Er is een tekort aan bestuurders"],
    ["waarschuwen", "De vakbond waarschuwde al lang"],
    ["de maatregel", "Die maatregelen zijn nodig"],
    ["zich ergeren aan", "Ik erger mij aan de vertragingen"],
    ["opleiden", "Ze leiden nieuwe mensen op"],
    ["de vakbond", "De vakbonden zijn boos"],
    ["betalen", "Hij heeft te veel betaald"],
    ["beslissen", "De minister besliste gisteren"],
    ["afspreken", "We hebben om acht uur afgesproken"],
    ["blijven", "Ik ben thuis gebleven"],
    ["ervoor zorgen dat", "Dat zorgt ervoor dat iedereen te laat komt"],
  ];
  for (const [term, text] of yes) assert.ok(usesTerm(term, text), `${term} in "${text}"`);
});

test("does not see words that are not there", () => {
  const no: [string, string][] = [
    ["aanwerven", "Ik ga aan de zee wonen"],
    ["de staking", "Ik sta hier al lang"],
    ["opleiden", "Hij staat op en gaat weg"],
    ["de maatregel", "Dat is de regel"],
    ["het tekort", "De film was te kort voor mij"],
    ["schrappen", "Dat is een schram"],
    ["werken", "Dat is een warm land"],
    ["de stap", "Hij stopt met roken"],
  ];
  for (const [term, text] of no) assert.ok(!usesTerm(term, text), `${term} not in "${text}"`);
});

test("scores a repeated sentence", () => {
  assert.equal(similarity("Ik ben naar de winkel geweest.", "ik ben naar de winkel geweest"), 1);
  assert.ok(similarity("Ik ben naar de winkel geweest", "ik heb gegaan naar de winkel") < 0.8);
  assert.deepEqual(compare("Het huis is groot.", "de huis is groot").map((w) => w.ok), [false, true, true, true]);
});

test("accepts real quotes and rejects invented ones", () => {
  const turns = [{ id: "a", text: "Gisteren ik heb gegaan naar de winkel met mijn vriend" }, { id: "b", text: "De huis is groot" }];
  assert.equal(locate("ik heb gegaan naar de winkel", turns), "a");
  assert.equal(locate("De huis", turns), "b");
  assert.equal(locate("Ik heb mijn sleutels vergeten", turns), null);
});

test("accepts a right word however the recogniser spells it", () => {
  for (const [want, heard] of [["aanwerven", "Anwerfen."], ["bijgevolg", "Bij gevolg."], ["gelijkaardig", "Gelijkkaardig."], ["oplossen", "Olossen."], ["de vakbond", "De vakbont."], ["klagen over", "klagen over"]]) assert.ok(judge(want!, heard!).ok, `${want} / ${heard}`);
});

test("rejects a wrong word, a wrong article and a missing article", () => {
  for (const [want, heard] of [["het ziekenhuis", "De ziekenhuis."], ["de opdracht", "Opdracht."], ["uitstellen", "opstellen"], ["gelijkaardig", "gelijktijdig"], ["het voorstel", "het voordeel"], ["de vertraging", "de vergadering"], ["aanwerven", ""]]) assert.ok(!judge(want!, heard!).ok, `${want} / ${heard}`);
});

test("the same mistake again is never accepted, not even in a long sentence", () => {
  const said = "Gisteren ik heb een artikel gelezen over de vertraging van de trein";
  const better = "Gisteren heb ik een artikel gelezen over de vertraging van de trein";
  assert.ok(!judge(better, said, said).ok);
  assert.ok(judge(better, better, said).ok);
  assert.ok(judge(better, "gisteren heb ik een artiekel gelezen over de fertraging van de trein", said).ok, "small recognition slips are forgiven");
  assert.ok(!judge("Ik neem elke dag de trein maar de prijs is te hoog", "ik neem elke dag de trein maar het prijs is te hoog", "Ik neem elke dag de trein maar het prijs is te hoog").ok);
});
