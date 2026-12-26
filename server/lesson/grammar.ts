/**
 * De or het, regular or irregular: facts a learner must be able to trust, so they come from tables and rules.
 * The language model is only asked about nouns that none of the rules settle.
 */
import type { Grammar, WordKind } from "../../shared/types.ts";

type Article = "de" | "het";

/* ---- Verbs ---- */

/** Infinitive: past singular, past plural, past participle. "+" marks verbs that take "zijn", "±" those that take both. */
const STRONG = `
bakken bakte bakten gebakken|bannen bande banden gebannen|barsten barstte barstten gebarsten +|bergen borg borgen geborgen|bidden bad baden gebeden|bieden bood boden geboden
bijten beet beten gebeten|binden bond bonden gebonden|blazen blies bliezen geblazen|blijken bleek bleken gebleken +|blijven bleef bleven gebleven +|blinken blonk blonken geblonken
braden braadde braadden gebraden|breken brak braken gebroken ±|brengen bracht brachten gebracht|brouwen brouwde brouwden gebrouwen|buigen boog bogen gebogen|denken dacht dachten gedacht
dingen dong dongen gedongen|doen deed deden gedaan|dragen droeg droegen gedragen|drijven dreef dreven gedreven ±|dringen drong drongen gedrongen|drinken dronk dronken gedronken
druipen droop dropen gedropen|duiken dook doken gedoken ±|dwingen dwong dwongen gedwongen|eten at aten gegeten|fluiten floot floten gefloten|gaan ging gingen gegaan +
gelden gold golden gegolden|geven gaf gaven gegeven|gieten goot goten gegoten|glijden gleed gleden gegleden ±|glimmen glom glommen geglommen|graven groef groeven gegraven
grijpen greep grepen gegrepen|hangen hing hingen gehangen|hebben had hadden gehad|heffen hief hieven geheven|helpen hielp hielpen geholpen|heten heette heetten geheten
hijsen hees hesen gehesen|houden hield hielden gehouden|houwen hieuw hieuwen gehouwen|jagen joeg/jaagde joegen/jaagden gejaagd|kiezen koos kozen gekozen|kijken keek keken gekeken
klimmen klom klommen geklommen ±|klinken klonk klonken geklonken|knijpen kneep knepen geknepen|komen kwam kwamen gekomen +|kopen kocht kochten gekocht|krijgen kreeg kregen gekregen
krimpen kromp krompen gekrompen +|kruipen kroop kropen gekropen ±|kunnen kon konden gekund|lachen lachte lachten gelachen|laden laadde laadden geladen|laten liet lieten gelaten
lezen las lazen gelezen|liegen loog logen gelogen|liggen lag lagen gelegen|lijden leed leden geleden|lijken leek leken geleken|lopen liep liepen gelopen ±
malen maalde maalden gemalen|melken molk/melkte molken/melkten gemolken|meten mat maten gemeten|mijden meed meden gemeden|moeten moest moesten gemoeten|mogen mocht mochten gemogen
nemen nam namen genomen|prijzen prees prezen geprezen|raden raadde raadden geraden|rijden reed reden gereden ±|rijgen reeg regen geregen|rijzen rees rezen gerezen +
roepen riep riepen geroepen|ruiken rook roken geroken|scheiden scheidde scheidden gescheiden|schelden schold scholden gescholden|schenden schond schonden geschonden|schenken schonk schonken geschonken
scheppen schiep schiepen geschapen|scheren schoor schoren geschoren|schieten schoot schoten geschoten ±|schijnen scheen schenen geschenen|schrijven schreef schreven geschreven|schrikken schrok schrokken geschrokken +
schuiven schoof schoven geschoven ±|slaan sloeg sloegen geslagen|slapen sliep sliepen geslapen|slijpen sleep slepen geslepen|slijten sleet sleten gesleten|slinken slonk slonken geslonken +
sluipen sloop slopen geslopen|sluiten sloot sloten gesloten|smelten smolt smolten gesmolten ±|smijten smeet smeten gesmeten|snijden sneed sneden gesneden|snuiten snoot snoten gesnoten
snuiven snoof snoven gesnoven|spannen spande spanden gespannen|spijten speet speten gespeten|spinnen spon sponnen gesponnen|splijten spleet spleten gespleten|spreken sprak spraken gesproken
springen sprong sprongen gesprongen ±|spuiten spoot spoten gespoten|staan stond stonden gestaan|steken stak staken gestoken|stelen stal stalen gestolen|sterven stierf stierven gestorven +
stijgen steeg stegen gestegen +|stinken stonk stonken gestonken|stoten stootte stootten gestoten|strijden streed streden gestreden|strijken streek streken gestreken|stuiven stoof stoven gestoven
treden trad traden getreden +|treffen trof troffen getroffen|trekken trok trokken getrokken ±|vallen viel vielen gevallen +|vangen ving vingen gevangen|varen voer voeren gevaren ±
vechten vocht vochten gevochten|vinden vond vonden gevonden|vlechten vlocht vlochten gevlochten|vliegen vloog vlogen gevlogen ±|vouwen vouwde vouwden gevouwen|vragen vroeg vroegen gevraagd
vreten vrat vraten gevreten|vriezen vroor vroren gevroren|wassen waste wasten gewassen|wegen woog wogen gewogen|werpen wierp wierpen geworpen|werven wierf wierven geworven
weten wist wisten geweten|weven weefde weefden geweven|wijken week weken geweken +|wijten weet weten geweten|wijzen wees wezen gewezen|willen wilde/wou wilden gewild
winden wond wonden gewonden|winnen won wonnen gewonnen|worden werd werden geworden +|wreken wreekte wreekten gewroken|wrijven wreef wreven gewreven|wringen wrong wrongen gewrongen
zeggen zei zeiden gezegd|zenden zond zonden gezonden|zien zag zagen gezien|zijn was waren geweest +|zingen zong zongen gezongen|zinken zonk zonken gezonken +
zitten zat zaten gezeten|zoeken zocht zochten gezocht|zuigen zoog zogen gezogen|zuipen zoop zopen gezopen|zullen zou zouden –|zwellen zwol zwollen gezwollen +
zinnen zon zonnen gezonnen|schrijden schreed schreden geschreden +|delven dolf dolven gedolven|kluiven kloof kloven gekloven|pluizen ploos plozen geplozen|schuilen schuilde/school schuilden/scholen geschuild/gescholen|luiken look loken geloken|zwelgen zwolg zwolgen gezwolgen|spugen spuugde/spoog spuugden/spogen gespuugd/gespogen|kwijten kweet kweten gekweten|hoeven hoefde hoefden gehoeven|zouten zoutte zoutten gezouten
zwemmen zwom zwommen gezwommen ±|zweren zwoer zwoeren gezworen|zwerven zwierf zwierven gezworven|zwijgen zweeg zwegen gezwegen`;

/** Verbs whose own beginning only looks like a prefix, or that go their own way. Their participle never gets an extra "ge". */
const WHOLE = `
beginnen begon begonnen begonnen +|bederven bedierf bedierven bedorven ±|bedriegen bedroog bedrogen bedrogen|bevelen beval bevalen bevolen|bewegen bewoog bewogen bewogen|bezwijken bezweek bezweken bezweken +
genezen genas genazen genezen ±|genieten genoot genoten genoten|gelijken geleek geleken geleken|vergelijken vergeleek vergeleken vergeleken|vergeten vergat vergaten vergeten ±|verliezen verloor verloren verloren
verdwijnen verdween verdwenen verdwenen +|verschijnen verscheen verschenen verschenen +|verslinden verslond verslonden verslonden|verwijten verweet verweten verweten|verdrieten verdroot verdroten verdroten
overlijden overleed overleden overleden +|ontstaan ontstond ontstonden ontstaan +|bevallen beviel bevielen bevallen +|vertrekken vertrok vertrokken vertrokken +|verlopen verliep verliepen verlopen +|vergaan verging vergingen vergaan +
overkomen overkwam overkwamen overkomen +|ervaren ervoer/ervaarde ervoeren/ervaarden ervaren|voorkomen voorkwam/kwam__voor voorkwamen/kwamen__voor voorkomen/voorgekomen|verjagen verjoeg/verjaagde verjoegen/verjaagden verjaagd
bestaan bestond bestonden bestaan|verstaan verstond verstonden verstaan`;

interface Forms { past: string; pasts: string; participle: string; aux: "" | "+" | "±"; /** The participle starts with a "ge" that a fixed prefix takes away. */ ge: boolean }
const table = (text: string, ge: boolean): [string, Forms][] =>
  text.split(/[|\n]/).filter((l) => l.trim()).map((l) => {
    const [infinitive, past, pasts, participle, aux] = l.trim().split(" ");
    return [infinitive!, { past: past!.replace(/__/g, " "), pasts: pasts!.replace(/__/g, " "), participle: participle!, aux: (aux ?? "") as Forms["aux"], ge }];
  });
const VERBS = new Map([...table(STRONG, true), ...table(WHOLE, false)]);

/** Never leave the verb: "begrijpen", "ontvangen". */
const FIXED = ["be", "ge", "er", "her", "mis", "ont", "ver"];
/** Usually leave the verb: "nam … aan", "aangenomen". */
const LOOSE = ["tegemoet", "terecht", "teweeg", "vooruit", "achteruit", "omhoog", "omlaag", "voorbij", "bijeen", "uiteen", "buiten", "binnen", "achter", "boven", "onder", "tegen", "terug", "samen", "thuis", "plaats", "paard", "groot", "dicht", "recht", "klaar", "kwijt", "voort", "adem", "auto", "deel", "door", "gade", "goed", "heen", "mede", "neer", "open", "over", "rond", "stil", "toe", "vast", "vrij", "voor", "waar", "weer", "weg", "les", "los", "mee", "vol", "aan", "bij", "uit", "af", "in", "na", "om", "op"];
/** The same letters, but here they stay in place. */
const STAY = new Set(["overwinnen", "overtreffen", "overwegen", "overdrijven", "overtreden", "overzien", "overgieten", "overschrijden", "overstijgen", "overvallen", "voorzien", "doorstaan", "doorzoeken", "doorbreken", "doorgronden", "omschrijven", "omgeven", "omsluiten", "ondergaan", "ondernemen", "onderzoeken", "onderhouden", "ondervinden", "onderbreken", "onderscheiden", "ondervragen", "onderschrijven", "onderdrukken", "onderbinden", "onderwerpen", "onderwijzen", "weerstaan", "weerhouden", "voldoen", "volbrengen", "volstaan", "aanbidden", "achterhalen"]);

function conjugate(verb: string): Forms | null {
  const known = VERBS.get(verb);
  if (known) return known;
  const loose = STAY.has(verb) ? undefined : LOOSE.find((p) => verb.startsWith(p) && conjugate(verb.slice(p.length)));
  if (loose) {
    const f = conjugate(verb.slice(loose.length))!;
    const apart = (s: string) => s.split("/").map((x) => `${x} ${loose}`).join("/");
    return { past: apart(f.past), pasts: apart(f.pasts), participle: loose + f.participle, aux: f.aux, ge: false };
  }
  const fixed = [...FIXED, ...(STAY.has(verb) ? LOOSE : [])].find((p) => verb.startsWith(p) && VERBS.has(verb.slice(p.length)));
  if (!fixed) return null;
  const f = VERBS.get(verb.slice(fixed.length))!;
  const joined = (s: string) => s.split("/").map((x) => fixed + x).join("/");
  // Which helper verb a prefixed verb takes cannot be read from the verb it is built on: "is gegaan", but "heeft begaan".
  return { past: joined(f.past), pasts: joined(f.pasts), participle: fixed + (f.ge ? f.participle.replace(/^ge/, "") : f.participle), aux: "", ge: false };
}

/** The infinitive inside "zich vergissen", "klagen over" or "een beslissing nemen". */
function infinitive(term: string): string | null {
  const words = term.toLowerCase().replace(/\(.*?\)/g, " ").split(/[\s,/]+/).filter((w) => /^[a-zà-ÿ]+$/.test(w) && w !== "zich");
  const verbs = words.filter((w) => /n$/.test(w) && w.length > 3);
  return verbs.find((w) => conjugate(w)) ?? (words.length ? (verbs[0] ?? null) : null);
}

export function verbForms(term: string): Grammar["verb"] {
  const verb = infinitive(term);
  if (!verb) return null;
  const f = conjugate(verb);
  if (!f) return { regular: true, past: "", participle: "" };
  const helper = f.aux === "+" ? "is " : f.aux === "±" ? "heeft/is " : "";
  const slash = (s: string) => s.replace(/\//g, " / ");
  return { regular: false, past: f.past.includes("/") ? slash(f.past) : `${f.past}, ${f.pasts}`, participle: helper + slash(f.participle) };
}

/* ---- Nouns ---- */

/** Common het-words that no ending gives away. The last part of a compound decides, so "verslag" also covers "jaarverslag". */
const HET = new Set(`aanbod aantal aas abonnement adres advies afscheid afval akkoord alarm alternatief ambacht antwoord apparaat archief artikel aspect atelier attest bad balkon bankstel bed bedrag bedrijf beeld been beest begin begrip belang beleid bericht beroep besluit bestand bestuur betoog bevel bewijs bezit bezoek bezwaar bier biljet blad bloed bod boek bord bos bot brein brood bruto budget buffet bureau café cadeau casino centrum cijfer circuit citaat comité compromis concept concert concours conflict congres contact contract contrast corps dak dal debat decor deel defect deficit detail diploma dier diner ding doel dorp dossier drama duel duin dutje effect ei eiland einde element elftal enthousiasme erfgoed evenwicht examen excuus experiment fabriek feest feit festival fonds fornuis front fruit gas gat gebaar gebak gebed gebergte gebied gebouw gebrek gebruik gedrag gedicht gedoe geduld geel geheel geheim geheugen gehoor geld geloof geluid geluk gemak gemiddelde genoegen genot geraamte gerecht geschenk geschil gesprek getal gevaar geval gevecht gevoel gevolg geweer geweld geweten gewicht gewricht gezag gezelschap gezicht gezin glas goed gordijn goud graan graf gras grondgebied haar hart heden heelal hek hemd herstel hersenletsel hof hok hoofd hooi hotel hout huis hulpmiddel huwelijk idee ijs ijzer incident inkomen instituut interview internet inzicht jaar jasje journaal kabinet kader kamp kanaal kantoor kapitaal kasteel kenteken kind klavier klimaat klooster koor kostuum krediet kruis kruispunt kussen kwaad kwartaal kwartier laboratorium land lawaai leer leger leven lichaam licht lid lied liedje lijf litteken loket loon lot lokaal maal maatpak magazine magazijn mandaat meel meer mengsel menu merk mes metaal meubel middel midden milieu miljard miljoen minimum maximum moment monster motief museum muziekstuk nadeel net netwerk nieuws nummer object offer ogenblik onderdeel onderscheid onderwerp onderwijs onderzoek onrecht ontbijt ontslag beslag ontwerp oog oor oordeel oosten orgaan orkest overleg overschot overzicht paar paard pak paleis papier paradijs park parket parlement parool part pakket patroon paspoort pensioen percentage perron personeel perspectief plafond plan plein plezier podium platteland portret potlood prestige principe probleem procent proces product profiel programma project protest publiek punt raam rapport recht record referendum refrein regime resultaat restaurant ritme risico riet rund salaris schaap schandaal schema scherm schilderij schip schrift seizoen signaal slachtoffer slot snoep spel spoor staal stadhuis stadion standpunt station statuut stelsel stof stuk succes symbool systeem tafereel tapijt tarief team tehuis tekort telefoonnummer teken terras terrein testament theater thema tijdperk tijdstip toerisme toestel toeval toezicht toilet toneel totaal touw traject transport trottoir type uitstel uiterlijk uniform uur vak vee veld verband verbod verdrag verdriet vergif verhaal verkeer verleden verlies verlof vermogen vermoeden verraad verschijnsel verschil verslag verstand vertrek vertrouwen vervoer verzet verzoek visum vlees vliegtuig vlees voedsel voertuig volk volume voorbeeld voordeel voorjaar voorstel voorval voornemen vraagstuk vuil vuur wapen wantrouwen water weekend weer westen werk wezen wiel woord wonder zaad zadel zand zicht ziekenhuis zilver zout zuiden noorden zwembad ziekteverlof zwaard`.split(/\s+/));
/** De-words that a rule below would get wrong. */
const DE = new Set("koning ring kring baan leraar prijs plaats macht nacht kracht klacht wacht aandacht opdracht gedachte gemeente geschiedenis gemeenschap getuige gezondheid geboorte gewoonte genade gevangenis geest gids garage film arm bal dag trein winkel stad straat tijd weg week maand avond ochtend regen zon oorlog vrede vrouw man vriend buur baas collega klant arbeider bediende minister burgemeester staat partij wet regel vraag reden oorzaak schuld taal zin les school klas leerling student kamer keuken tafel stoel deur muur tuin auto fiets bus tram file snelheid afstand reis vakantie zee berg rivier lucht wind sneeuw boom bloem hond kat vogel vis kip koe melk kaas boter soep wijn koffie thee suiker mond slag neus hand voet rug buik huid ziekte pijn dokter apotheek griep koorts verkoudheid jas broek trui schoen hoed tas sleutel krant brief foto computer telefoon pers stem kunst muziek dans sport wedstrijd ploeg speler verpleger brandweer afweer plicht staking vakbond werkgever werknemer loonkost index belasting begroting munt bank rekening lening hypotheek huur koop markt".split(" "));

const HET_ENDINGS = /(?:tje|etje|pje|kje|isme|ment|sel|dom|um|aat|eel|ooi|asme)$/;
const DE_ENDINGS = /(?:heid|teit|tie|sie|cie|gie|fie|nie|rie|ing|iek|ij|nis|schap|uur|ade|age|ide|ine|se|theek|ist|aar|eur|ant|ent|es|in|ster|loog|erd|aard|ette|suur|ade|te|de)$/;
/** Endings of the list above that contradict what the noun really is. */
const NOT_ENDINGS = /(?:beleid|parket|regime|einde|gemiddelde|gebergte|geraamte)$/;

const main = (term: string) => term.toLowerCase().replace(/\(.*?\)/g, " ").replace(/^(de|het|een)\s+/, "").split(/[\s,/]+/).filter(Boolean);

/** What the language itself says about a noun, or null when only a dictionary could tell. */
export function articleByRule(term: string): Article | null {
  const words = main(term);
  // In "de minister van Justitie" the first word decides, in "de openbare weg" the last one.
  const cut = words.findIndex((w) => /^(van|voor|in|op|aan|over|met|tot|uit|naar|bij|om|onder|tegen)$/.test(w));
  const noun = (cut > 0 ? words.slice(0, cut) : words).at(-1);
  if (!noun) return null;
  if (HET.has(noun)) return "het";
  if (DE.has(noun)) return "de";
  if (/(?:tje|etje|pje|kje|sje)$/.test(noun)) return "het";
  const last = (set: Set<string>) => {
    for (let i = 2; i <= noun.length - 4; i++) if (set.has(noun.slice(i))) return noun.length - i;
    return 0;
  };
  const [het, de] = [last(HET), last(DE)];
  if (/ding$/.test(noun) === false && het && het >= de && !DE_ENDINGS.test(noun)) return "het";
  if (de && de > het) return "de";
  if (DE_ENDINGS.test(noun) && !NOT_ENDINGS.test(noun)) {
    if (het >= 5) return "het";
    if (/(?:heid|teit|tie|sie|cie|gie|ing|iek|ij|nis|theek|ist|eur|suur|loog|ster)$/.test(noun)) return "de";
  }
  if (HET_ENDINGS.test(noun) && noun.length > 4) return /(?:isme|asme|ment|sel|dom|um)$/.test(noun) ? "het" : null;
  return null;
}

/** "het nieuwe rapport": the text itself often shows the article, as long as the noun is singular. */
export function articleInText(noun: string, sentence: string): Article | null {
  const words = sentence.toLowerCase().split(/[^\p{L}'’-]+/u).filter(Boolean);
  const found = new Set<Article>();
  words.forEach((w, i) => {
    if (w !== noun) return;
    const before = words[i - 1] ?? "";
    const marker = /^(de|het|dit|dat|deze|die|ons|onze|elk|elke)$/.test(before) ? before : /e$/.test(before) && !/^(de|deze|die|onze|elke)$/.test(before) ? (words[i - 2] ?? "") : "";
    if (/^(het|dit|elk|ons)$/.test(marker)) found.add("het");
    // "dat" and "die" also start clauses, so on their own they prove little.
    if (/^(de|deze|onze|elke)$/.test(marker)) found.add("de");
  });
  return found.size === 1 ? [...found][0]! : null;
}

export interface Word { back: string; front?: string; wordKind: WordKind; /** The article the model gave. */ article?: string; sentence?: string }

const VERB_IN_FRENCH_OR_ENGLISH = /^(to |(s['’]|se )?\p{L}+(er|ir|re|oir)\b)/iu;

/** Words saved before the app asked for their kind. French and English translations of verbs are easy to spot. */
export function guessKind(back: string, front: string): WordKind {
  const words = back.trim().split(/\s+/);
  if (words.length > 5) return "sentence";
  if (/samenzijn$/i.test(back)) return "noun";
  const verb = infinitive(back.replace(/^(de|het)\s+/i, ""));
  if (verb && words.length <= 3 && (VERB_IN_FRENCH_OR_ENGLISH.test(front.trim()) || (words.length === 1 && VERBS.has(verb)))) return "verb";
  if (/^(de|het|een) \S/i.test(back)) return "noun";
  return words.length <= 2 && articleByRule(back) && !/(s|en)$/.test(back) ? "noun" : "";
}

/** The dictionary form as it should be learned: nouns with their article, verbs without one, whatever the model wrote. */
export function dictionaryForm(term: string, kind: WordKind, article: Article | null): string {
  const bare = term.trim().replace(/^(de|het|een)\s+/i, "");
  if (kind === "verb") return bare;
  // "fundamenteel recht" becomes "het fundamentele recht" with an article, so an adjective without one is left alone.
  return article && (bare !== term.trim() || !/\s/.test(bare)) ? `${article} ${bare}` : term.trim();
}

export function grammarOf(w: Word): Grammar {
  // "het eten" with its article is a noun, whatever the model called it.
  const kind = !w.wordKind || (/^(other|expression)$/.test(w.wordKind) && /^(de|het) \S+$/i.test(w.back)) ? guessKind(w.back, w.front ?? "") : w.wordKind;
  if (kind === "verb") return { article: null, verb: verbForms(w.back) };
  if (kind !== "noun") return { article: null, verb: null };
  const given = /^(de|het)\s/i.exec(w.back)?.[1]?.toLowerCase() ?? w.article?.toLowerCase();
  const noun = main(w.back).at(-1) ?? "";
  const article = articleByRule(w.back) ?? (w.sentence ? articleInText(noun, w.sentence) : null) ?? (given === "de" || given === "het" ? given : null);
  return { article, verb: null };
}
