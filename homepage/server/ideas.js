// Ideas board: idea -> doing -> done, or parked. A project is a list of
// small steps and a line saying what finished looks like.

import { randomUUID } from 'node:crypto';
import { deletePhoto, savePhoto } from '../lib/photos.js';

const KEY = 'ideas';
const STATUSES = ['idea', 'doing', 'parked', 'done'];
const load = (store) => store.get(KEY, []);
const str = (v, max) => String(v ?? '').trim().slice(0, max);

function clean(body, old, fail) {
  const out = {};
  if ('title' in body) {
    out.title = str(body.title, 120);
    if (!out.title) fail(400, 'Give the idea a name');
  }
  if ('goal' in body) out.goal = str(body.goal, 300);
  if ('who' in body) out.who = str(body.who, 120);
  if ('notes' in body) out.notes = str(body.notes, 5000);
  if ('status' in body) {
    if (!STATUSES.includes(body.status)) fail(400, `Status must be one of ${STATUSES.join(', ')}`);
    out.status = body.status;
  }
  if ('steps' in body) {
    if (!Array.isArray(body.steps) || body.steps.length > 100) fail(400, 'steps must be a list of up to 100');
    // Ticks come from what is saved, so editing the text on one screen can't
    // undo a step ticked on another.
    out.steps = body.steps.map((s) => ({ was: old?.steps.find((o) => o.id === s?.id), text: str(s?.text, 200) }))
      .filter((s) => s.text)
      .map(({ was, text }) => ({ id: was?.id || randomUUID(), text, done: was?.done || false }));
  }
  return out;
}

export const routes = {
  'GET /api/ideas': ({ store }) => ({ ideas: load(store) }),

  'POST /api/ideas': async ({ store, body, emit, fail }) => {
    const now = new Date().toISOString();
    const idea = {
      id: randomUUID(), goal: '', who: '', notes: '', steps: [], photo: null,
      ...clean({ ...body, title: body.title, status: 'idea' }, null, fail),
      createdAt: now, touchedAt: now, startedAt: null, finishedAt: null,
    };
    await store.set(KEY, [idea, ...load(store)]);
    emit('ideas');
    return { idea };
  },

  // photo: a new picture, null to remove it, or left out to keep it.
  'PATCH /api/ideas/:id': async ({ store, params, body, emit, fail }) => {
    const find = () => load(store).find((i) => i.id === params.id) || fail(404, 'No such idea');
    clean(body, find(), fail);
    const photo = body.photo ? await savePhoto(store, body.photo, fail) : null;
    const old = find(); // read again: it may have changed while the photo was saved
    const now = new Date().toISOString();
    const idea = { ...old, ...clean(body, old, fail), ...('photo' in body && { photo }), touchedAt: now };
    if (idea.status === 'doing') idea.startedAt ||= now;
    idea.finishedAt = idea.status === 'done' ? old.finishedAt || now : null;
    await store.set(KEY, load(store).map((i) => (i === old ? idea : i)));
    if (idea.photo !== old.photo) await deletePhoto(store, old.photo);
    emit('ideas');
    return { idea };
  },

  'POST /api/ideas/:id/steps/:step': async ({ store, params, body, emit, fail }) => {
    const old = load(store).find((i) => i.id === params.id);
    if (!old?.steps.some((s) => s.id === params.step)) fail(404, 'No such step');
    const steps = old.steps.map((s) => (s.id === params.step ? { ...s, done: !!body.done } : s));
    const idea = { ...old, steps, touchedAt: new Date().toISOString() };
    await store.set(KEY, load(store).map((i) => (i === old ? idea : i)));
    emit('ideas');
    return { idea };
  },

  'DELETE /api/ideas/:id': async ({ store, params, emit, fail }) => {
    const old = load(store).find((i) => i.id === params.id) || fail(404, 'No such idea');
    await store.set(KEY, load(store).filter((i) => i !== old));
    await deletePhoto(store, old.photo);
    emit('ideas');
  },
};
