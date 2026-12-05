// Restoring a backup (POST /api/restore, db.js restoreGames): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'checkpoint-restore-'));
const store = await import('./db.js');
const { STATUSES } = await import('./games.js');

const exported = () => JSON.parse(JSON.stringify({ app: 'checkpoint', exportedAt: store.now(), ...store.exportAll() }));
const restore = (data) => store.restoreGames(data, STATUSES);

test('a backup comes back as it was exported; the same games keep their covers', () => {
  const zelda = store.insertGame({ igdb_id: 1, name: 'Zelda', platforms: ['Switch'], genres: ['Adventure'], igdb_cover_id: 'co1', cover_file: 'zelda.jpg', cover_source: 'igdb',
    status: 'playing', rating: 9, played_on: ['Switch'], started_on: '2026-10', steam_appid: null });
  const own = store.insertGame({ name: 'Brettspiel', status: 'finished', finished_on: '2026-11-02', notes: 'mit Anna' });
  store.insertGame({ igdb_id: 2, name: 'Hades', status: 'backlog', steam_appid: 1145360, steam_minutes: 600 });
  const backup = exported();

  assert.deepEqual(restore({ app: 'checkpoint' }).removedCovers, ['zelda.jpg'], 'an empty backup: no games, their covers go');
  assert.equal(store.listGames().length, 0);
  const { games, withoutCover } = restore(backup);
  assert.equal(games, 3);
  assert.deepEqual(exported().games, backup.games);
  assert.deepEqual(withoutCover.sort(), [zelda, zelda + 2].sort(), 'from IGDB and without a cover: theirs comes again');

  store.updateGame(zelda, { cover_file: 'zelda2.jpg', cover_source: 'igdb' }, { touch: false });
  const again = restore(backup);
  assert.deepEqual(again.removedCovers, []);
  assert.equal(store.getGame(zelda).cover_file, 'zelda2.jpg', 'the same game: its cover stays');
  assert.equal(store.getGame(own).notes, 'mit Anna');
});

test('another game under the same id is replaced, cover and all', () => {
  const backup = exported();
  const zelda = backup.games.find((g) => g.name === 'Zelda');
  const { removedCovers } = restore({ ...backup, games: backup.games.map((g) => (g === zelda ? { ...g, igdb_id: 99, name: 'Metroid' } : g)) });
  assert.deepEqual(removedCovers, ['zelda2.jpg']);
  assert.equal(store.getGame(zelda.id).name, 'Metroid');
  assert.equal(store.getGame(zelda.id).cover_file, null);
});

test('a broken backup changes nothing', () => {
  const before = exported().games;
  const [first] = before;
  assert.throws(() => restore({ app: 'regal', games: [] }), { code: 'not_a_backup' });
  assert.throws(() => restore({ app: 'checkpoint', games: [{ ...first, status: 'won' }] }), { code: 'bad_backup', detail: 'games 1: status' });
  assert.throws(() => restore({ app: 'checkpoint', games: [{ ...first, rating: 11 }] }), { detail: 'games 1: rating' });
  assert.throws(() => restore({ app: 'checkpoint', games: [{ ...first, platforms: 'Switch' }] }), { detail: 'games 1: platforms' });
  const fromIgdb = before.find((g) => g.igdb_id);
  assert.throws(() => restore({ app: 'checkpoint', games: [fromIgdb, { ...fromIgdb, id: fromIgdb.id + 100 }] }), { code: 'bad_backup' }, 'the same IGDB game twice');
  assert.throws(() => restore({ app: 'checkpoint', games: [{ id: 5, status: 'backlog' }] }), { code: 'bad_backup' }, 'no name');
  assert.deepEqual(exported().games, before);
});

test('earlier playthroughs, people, owned on and your own times come back too', () => {
  const id = store.insertGame({ igdb_id: 40, name: 'Celeste', status: 'finished', rating: 9, played_on: ['Switch'], started_on: '2024-01', finished_on: '2024-02',
    owned_on: ['Switch'], manual_minutes: 600, hours_main: 8, hours_main_own: 1, played_with: [{ id: 3, name: 'Anna' }], recommended_by: [{ id: 9, name: 'Ben' }] });
  store.startReplay(id, '2026-12-01');
  assert.deepEqual(store.listPlaythroughs(id).map((p) => [p.status, p.started_on, p.finished_on, p.platform, p.rating]), [['finished', '2024-01', '2024-02', 'Switch', 9]]);
  assert.deepEqual([store.getGame(id).status, store.getGame(id).started_on, store.getGame(id).finished_on], ['playing', '2026-12-01', null]);
  const backup = exported();
  assert.equal(backup.playthroughs.length, 1);

  restore({ app: 'checkpoint' });
  assert.equal(store.listPlaythroughs(id).length, 0, 'the game went, its playthroughs with it');
  const { playthroughs } = restore(backup);
  assert.equal(playthroughs, 1);
  const again = exported();
  assert.deepEqual(again, { ...backup, exportedAt: again.exportedAt });
  assert.deepEqual(store.getGame(id).played_with, [{ id: 3, name: 'Anna' }]);

  // A backup from before these: the game comes back without them
  const old = { ...backup, games: backup.games.map(({ owned_on, manual_minutes, hours_main_own, played_with, recommended_by, ...g }) => g) };
  delete old.playthroughs;
  restore(old);
  const game = store.getGame(id);
  assert.deepEqual([game.owned_on, game.manual_minutes, game.hours_main_own, game.played_with], [[], null, 0, []]);
  assert.equal(store.listPlaythroughs(id).length, 1, 'without playthroughs in the file, the ones here stay');

  const first = backup.games.find((g) => g.id === id);
  assert.throws(() => restore({ ...backup, games: [{ ...first, played_with: ['Anna'] }] }), { detail: 'games 1: played_with' });
  assert.throws(() => restore({ ...backup, playthroughs: [{ ...backup.playthroughs[0], game_id: 999 }] }), { detail: 'playthroughs 1: game_id' });
  assert.throws(() => restore({ ...backup, playthroughs: [{ ...backup.playthroughs[0], status: 'won' }] }), { detail: 'playthroughs 1: status' });
});

test("a game's series and DLC", () => {
  const witcher = store.insertGame({ igdb_id: 1942, name: 'The Witcher 3', franchise: 'The Witcher', release_date: '2015-05-19', status: 'finished' });
  const first = store.insertGame({ igdb_id: 80, name: 'The Witcher', franchise: 'The Witcher', release_date: '2007-10-26', status: 'backlog' });
  const wine = store.insertGame({ igdb_id: 12500, name: 'Blood and Wine', franchise: 'The Witcher', game_type: 'Expansion', parent_igdb_id: 1942, status: 'backlog' });
  const related = store.relatedGames(store.getGame(witcher));
  assert.deepEqual(related.series.map((g) => g.id), [first], 'its own DLC are not in the series');
  assert.deepEqual(related.dlc.map((g) => g.id), [wine]);
  assert.equal(related.parent, null);
  assert.equal(store.relatedGames(store.getGame(wine)).parent.id, witcher);
});
