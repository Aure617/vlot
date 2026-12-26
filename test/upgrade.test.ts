/** People who already use Vlot keep everything when a new version changes the database. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { startApp } from "./server.ts";

/** The tables of the first version, as they were. */
const FIRST = `
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);
CREATE TABLE resources (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', url TEXT,
  text TEXT NOT NULL DEFAULT '', segments TEXT, youtube_id TEXT, media TEXT, media_type TEXT, duration REAL,
  status TEXT NOT NULL, error TEXT, progress REAL NOT NULL DEFAULT 0, prepared TEXT, created_at TEXT NOT NULL
);
CREATE TABLE cards (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL,
  example TEXT NOT NULL DEFAULT '', example_translation TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL,
  session_id INTEGER, due TEXT, interval REAL NOT NULL DEFAULT 0, ease REAL NOT NULL DEFAULT 2.5,
  reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX cards_due ON cards(due);
CREATE UNIQUE INDEX cards_unique ON cards(kind, back COLLATE NOCASE, front COLLATE NOCASE);
INSERT INTO settings VALUES (1, '{"name":"Thomas","onboarded":true,"feeds":["https://www.bruzz.be/rss.xml","https://example.org/feed"]}');
INSERT INTO resources (id, kind, title, text, status, created_at) VALUES (1, 'text', 'De trein', 'De vakbonden staken en de treinen rijden niet.', 'ready', '2026-12-24T10:00:00.000Z');
INSERT INTO cards (id, kind, front, back, resource_id, due, reps, interval, created_at) VALUES
  (1, 'word', 'le syndicat', 'de vakbond', 1, '2026-12-24T10:05:00.010Z', 0, 0, '2026-12-24T10:05:00.000Z'),
  (2, 'word', 'faire grève', 'staken', 1, NULL, 0, 0, '2026-12-24T10:01:00.000Z'),
  (3, 'word', 'défendre', 'de verdedigen', 1, '2027-01-03T10:00:00.000Z', 3, 10, '2026-12-24T10:01:00.000Z'),
  (5, 'word', 'la grève', 'de staking', 1, '2027-01-02T10:00:00.000Z', 2, 6, '2026-12-24T10:09:00.000Z'),
  (4, 'mistake', 'ik heb gegaan', 'ik ben gegaan', NULL, '2026-12-25T10:00:00.000Z', 1, 1, '2026-12-24T11:00:00.000Z');`;

test("an existing library moves to the new version without losing anything", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vlot-upgrade-"));
  const old = new DatabaseSync(path.join(dir, "vlot.db"));
  old.exec(FIRST);
  old.close();
  for (const round of [1, 2]) {
    assert.equal(existsSync(path.join(dir, "vlot-before-upgrade.db")), round === 2, "an untouched copy is kept");
    const app = await startApp({ DATA_DIR: dir });
    try {
      const { settings } = (await app.call("GET", "/status")).data;
      assert.equal(settings.name, "Thomas");
      assert.deepEqual(settings.sources.map((s: any) => [s.title, s.feed]), [["Bruzz", "https://www.bruzz.be/rss.xml"], ["", "https://example.org/feed"]]);
      const cards = new Map<number, any>((await app.call("GET", "/cards")).data.map((c: any) => [c.id, c]));
      assert.equal(cards.size, 5, `start ${round}`);
      assert.deepEqual([1, 2, 3, 5].map((id) => cards.get(id).saved), [true, false, false, true], "only what he saved himself counts as saved, also after a review");
      assert.equal(cards.get(1).sources[0].title, "De trein");
      assert.equal(cards.get(2).grammar.verb.regular, true);
      assert.deepEqual([cards.get(3).back, cards.get(3).interval, cards.get(3).reps], ["verdedigen", 10, 3], "an old wrong article goes, the study history stays");
      assert.equal((await app.call("GET", "/resources")).data[0].saves, 2);
    } finally {
      await app.stop();
    }
  }
  rmSync(dir, { recursive: true });
});
