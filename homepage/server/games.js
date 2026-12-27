// Family games: what you own, and every time you played, with who won.
// The scoreboard is worked out from the plays by the widget.

import { randomUUID } from 'node:crypto';
import { deletePhoto, savePhoto } from '../lib/photos.js';
import { dayKey } from '../lib/time.js';
import { readDate } from './books.js';

const KEY = 'games';
const load = (store) => store.get(KEY, { games: [], plays: [] });
const str = (v, max) => String(v ?? '').trim().slice(0, max);

// Names, without blanks or the same name twice.
function names(list, fail) {
  if (!Array.isArray(list) || list.length > 50) fail(400, 'Names must be a list of up to 50');
  const out = new Map();
  for (const n of list.map((v) => str(v, 60)).filter(Boolean)) if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), n);
  return [...out.values()];
}

function cleanGame(body, fail) {
  const out = {};
  if ('name' in body) {
    out.name = str(body.name, 120);
    if (!out.name) fail(400, 'What is the game called?');
  }
  if ('notes' in body) out.notes = str(body.notes, 2000);
  return out;
}

function cleanPlay(body, db, config, fail) {
  if (!db.games.some((g) => g.id === body.gameId)) fail(400, 'Pick a game');
  const today = dayKey(new Date(), config.timezone);
  const on = readDate(body.on || today, today);
  if (on?.length !== 10) fail(400, 'Pick the day you played, today or earlier');
  const players = names(body.players, fail);
  if (!players.length) fail(400, 'Who played?');
  const won = new Set(names(body.winners ?? [], fail).map((n) => n.toLowerCase()));
  const winners = players.filter((p) => won.has(p.toLowerCase()));
  if (winners.length !== won.size) fail(400, 'The winner has to be someone who played');
  return { gameId: body.gameId, on, players, winners, notes: str(body.notes, 500) };
}

export const routes = {
  'GET /api/games': ({ store }) => load(store),

  'POST /api/games': async ({ store, body, emit, fail }) => {
    const fields = cleanGame({ notes: '', ...body, name: body.name }, fail);
    const photo = body.photo ? await savePhoto(store, body.photo, fail) : null;
    const game = { id: randomUUID(), ...fields, photo, addedAt: new Date().toISOString() };
    const db = load(store);
    await store.set(KEY, { ...db, games: [...db.games, game] });
    emit('games');
    return { game };
  },

  // photo: a new picture, null to remove it, or left out to keep it.
  'PATCH /api/games/:id': async ({ store, params, body, emit, fail }) => {
    const find = () => load(store).games.find((g) => g.id === params.id) || fail(404, 'No such game');
    find();
    const fields = cleanGame(body, fail);
    if ('photo' in body) fields.photo = body.photo ? await savePhoto(store, body.photo, fail) : null;
    const old = find(); // read again: it may have changed while the photo was saved
    const db = load(store);
    const game = { ...old, ...fields };
    await store.set(KEY, { ...db, games: db.games.map((g) => (g === old ? game : g)) });
    if (game.photo !== old.photo) await deletePhoto(store, old.photo);
    emit('games');
    return { game };
  },

  // Also removes the game's plays, so its wins leave the scoreboard.
  'DELETE /api/games/:id': async ({ store, params, emit, fail }) => {
    const db = load(store);
    const old = db.games.find((g) => g.id === params.id) || fail(404, 'No such game');
    await store.set(KEY, { games: db.games.filter((g) => g !== old), plays: db.plays.filter((p) => p.gameId !== old.id) });
    await deletePhoto(store, old.photo);
    emit('games');
  },

  'POST /api/plays': async ({ store, config, body, emit, fail }) => {
    const db = load(store);
    const play = { id: randomUUID(), ...cleanPlay(body, db, config, fail) };
    await store.set(KEY, { ...db, plays: [...db.plays, play] });
    emit('games');
    return { play };
  },

  'PATCH /api/plays/:id': async ({ store, config, params, body, emit, fail }) => {
    const db = load(store);
    const old = db.plays.find((p) => p.id === params.id) || fail(404, 'No such play');
    const play = { id: old.id, ...cleanPlay({ ...old, ...body }, db, config, fail) };
    await store.set(KEY, { ...db, plays: db.plays.map((p) => (p === old ? play : p)) });
    emit('games');
    return { play };
  },

  'DELETE /api/plays/:id': async ({ store, params, emit, fail }) => {
    const db = load(store);
    if (!db.plays.some((p) => p.id === params.id)) fail(404, 'No such play');
    await store.set(KEY, { ...db, plays: db.plays.filter((p) => p.id !== params.id) });
    emit('games');
  },
};
