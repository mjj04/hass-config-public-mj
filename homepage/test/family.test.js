import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './helpers.js';

const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;
let app;
const call = (method, p, body) => app.json(p, { method, body });
const photos = () => readdir(path.join(app.dir, 'data', 'photos'));

before(async () => { app = await startServer('pages: [{ title: Games, widgets: [{ type: games }, { type: ideas }] }]\n'); });
after(() => app?.stop());

test('games, photos and plays', async () => {
  assert.equal((await call('POST', '/api/games', {})).status, 400);
  assert.equal((await call('POST', '/api/games', { name: 'x', photo: 'data:image/jpeg;base64,PHN2Zz4=' })).status, 400);
  assert.equal((await call('POST', '/api/games', { name: 'x', photo: 'data:image/jpeg;base64,/w==' })).status, 400);
  const { game } = (await call('POST', '/api/games', { name: 'Catan', photo: JPEG })).body;
  const res = await fetch(`${app.base}/photos/${game.photo}`);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(`${app.base}/photos/..%2fdb.json`)).status, 404);

  // Other edits keep the photo; a new one replaces the file.
  assert.equal((await call('PATCH', `/api/games/${game.id}`, { notes: 'Box is torn' })).body.game.photo, game.photo);
  await call('PATCH', `/api/games/${game.id}`, { photo: JPEG });
  assert.equal((await photos()).length, 1);

  const play = (body) => call('POST', '/api/plays', { gameId: game.id, on: '2025-12-25', players: ['Ann', 'Bob'], winners: ['bob'], ...body });
  const first = (await play({ players: ['Ann', ' Bob ', 'ann', ''] })).body.play;
  assert.deepEqual([first.players, first.winners], [['Ann', 'Bob'], ['Bob']]);
  assert.deepEqual((await play({ winners: [] })).body.play.winners, []); // a draw, or the game won
  for (const bad of [{ winners: ['Cat'] }, { players: [] }, { players: 'Ann' }, { on: '2999-01-01' }, { on: '2025' }, { gameId: 'x' }]) {
    assert.equal((await play(bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual((await call('PATCH', `/api/plays/${first.id}`, { winners: ['Ann'] })).body.play.winners, ['Ann']);

  await call('DELETE', `/api/games/${game.id}`);
  assert.deepEqual((await call('GET', '/api/games')).body, { games: [], plays: [] });
  assert.equal((await photos()).length, 0);
});

test('an idea from start to finish', async () => {
  assert.equal((await call('POST', '/api/ideas', { title: ' ' })).status, 400);
  const { idea: { id, status } } = (await call('POST', '/api/ideas', { title: 'Marble run', status: 'done' })).body;
  assert.equal(status, 'idea');
  const patch = async (body) => (await call('PATCH', `/api/ideas/${id}`, body)).body.idea;

  let idea = await patch({ status: 'doing', steps: [{ text: 'Find tubes' }, { text: ' ' }, { text: 'Tape them' }] });
  assert.ok(idea.startedAt);
  assert.deepEqual(idea.steps.map((s) => s.text), ['Find tubes', 'Tape them']);
  const [a, b] = idea.steps;
  await call('POST', `/api/ideas/${id}/steps/${a.id}`, { done: true });
  assert.equal((await call('POST', `/api/ideas/${id}/steps/nope`, { done: true })).status, 404);

  // Renaming and reordering keeps the ticks, whatever the other screen says.
  idea = await patch({ steps: [b, { ...a, text: 'Find 6 tubes', done: false }] });
  assert.deepEqual(idea.steps.map((s) => [s.text, s.done]), [['Tape them', false], ['Find 6 tubes', true]]);

  idea = await patch({ status: 'done', photo: JPEG });
  assert.ok(idea.finishedAt);
  assert.equal((await patch({ notes: 'Loud' })).finishedAt, idea.finishedAt);
  assert.equal((await patch({ status: 'doing' })).finishedAt, null);
  assert.equal((await call('PATCH', `/api/ideas/${id}`, { status: 'nope' })).status, 400);
  await call('DELETE', `/api/ideas/${id}`);
  assert.equal((await photos()).length, 0);
});
