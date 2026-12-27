// Book inventory. Every physical copy, ebook and audiobook gets a short
// permanent ID (BK-0001, EB-0002, AB-0003) to print on a sticker. Numbers
// are never reused, so an old sticker can't end up pointing at a new book.
// Adding by ISBN fills in the details from Open Library.

import bwip from 'bwip-js';
import { resolveRoom } from '../lib/config.js';
import { dayKey } from '../lib/time.js';

const KEY = 'books';
const PREFIX = { physical: 'BK', ebook: 'EB', audiobook: 'AB' };
const LOOKUP = 'https://openlibrary.org';

// ISBN-10 or -13 (hyphens allowed, plus the 2 or 5 digit price add-on some
// scanners append) to ISBN-13, or null if it isn't a valid ISBN.
export function isbn13(value) {
  const s = String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((n, c, i) => n + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    if (sum % 11) return null;
    const core = `978${s.slice(0, 9)}`;
    return core + ((10 - (weigh(core) % 10)) % 10);
  }
  const m = /^(97[89]\d{10})(\d{2}|\d{5})?$/.exec(s);
  return m && weigh(m[1]) % 10 === 0 ? m[1] : null;
}
const weigh = (digits) => [...digits].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);

// When a book was read, to ISO: 25/12/2019, 12/2019 or just 2019 (old reads are
// rarely remembered to the day). '' if blank, null if it isn't a past date.
export function readDate(value, today) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const uk = /^(?:(?:(\d{1,2})[/.-])?(\d{1,2})[/.-])?(\d{4})$/.exec(s);
  const [y, m, d] = uk ? [uk[3], uk[2], uk[1]] : /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s)?.slice(1) || [];
  if (!y) return null;
  const iso = [y, m?.padStart(2, '0'), d?.padStart(2, '0')].filter(Boolean).join('-');
  const date = new Date(iso);
  // startsWith: JavaScript turns 31 February into 3 March.
  return y >= '1900' && iso <= today && !Number.isNaN(+date) && date.toISOString().startsWith(iso) ? iso : null;
}

const load = (store) => store.get(KEY, { next: 1, items: [] });
const str = (v, max) => String(v ?? '').trim().slice(0, max);

function clean(body, kind, config, fail) {
  const out = {};
  if ('title' in body) {
    out.title = str(body.title, 200);
    if (!out.title) fail(400, 'Title is required');
  }
  if ('authors' in body) out.authors = str(body.authors, 200);
  if ('owner' in body) out.owner = str(body.owner, 60);
  if ('notes' in body) {
    out.notes = String(body.notes ?? '').trim();
    if (out.notes.length > 5000) fail(400, 'Notes can be up to 5000 characters');
  }
  if ('reads' in body) {
    if (!Array.isArray(body.reads) || body.reads.length > 200) fail(400, 'reads must be a list of up to 200');
    const today = dayKey(new Date(), config.timezone);
    out.reads = body.reads.map((r) => {
      const by = str(r?.by, 60);
      if (!by) fail(400, 'Say who read it');
      const on = readDate(r.on, today);
      if (on === null) fail(400, `"${str(r.on, 20)}" is not a past date. Use 25/12/2019, 12/2019 or 2019, or leave it blank`);
      return { by, on };
    });
  }
  if (kind === 'physical') {
    if ('room' in body) out.room = body.room ? resolveRoom(config, str(body.room, 60)) : null;
    if ('shelf' in body) out.shelf = str(body.shelf, 60);
    if ('lentTo' in body) out.lentTo = str(body.lentTo, 60);
  } else if ('url' in body) {
    out.url = str(body.url, 500);
    if (out.url && !/^https?:\/\//i.test(out.url)) fail(400, 'The link must start with http:// or https://');
  }
  return out;
}

async function lookup(isbn, config, fail) {
  const key = `ISBN:${isbn}`;
  let data;
  try {
    const res = await fetch(`${config.books?.lookup || LOOKUP}/api/books?bibkeys=${key}&format=json&jscmd=data`,
      { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    data = (await res.json())[key];
  } catch (err) {
    fail(502, `Book lookup failed (${err.message})`);
  }
  if (!data?.title) fail(404, 'Open Library does not know this book');
  const cover = String(data.cover?.medium || '');
  return {
    title: str([data.title, data.subtitle].filter(Boolean).join(': '), 200),
    authors: str((data.authors || []).map((a) => a.name).join(', '), 200),
    cover: cover.startsWith('https://') ? cover : null,
  };
}

const svg = (bcid, text, extra) => bwip.toSVG({ bcid, text, scale: 1, ...extra });

export const routes = {
  'GET /api/books': ({ store }) => ({ books: load(store).items }),

  // { isbn } looks the book up; { title, authors } adds it by hand. A book
  // you already have is reported, not added, unless `copy` is true.
  'POST /api/books': async ({ store, config, body, emit, fail }) => {
    const kind = body.kind || 'physical';
    if (!Object.hasOwn(PREFIX, kind)) fail(400, `Kind must be one of ${Object.keys(PREFIX).join(', ')}`);
    const isbn = body.isbn ? isbn13(body.isbn) : null;
    if (body.isbn && !isbn) fail(400, 'Not a valid ISBN');
    if (!isbn && !('title' in body)) fail(400, 'An ISBN or a title is required');
    const fields = clean(body, kind, config, fail);
    const owned = () => (isbn && !body.copy ? load(store).items.filter((b) => b.isbn === isbn && b.kind === kind) : []);

    let duplicates = owned();
    if (duplicates.length) return { duplicates };
    const found = fields.title ? {} : await lookup(isbn, config, fail);
    duplicates = owned(); // the same book may have been scanned twice while we waited
    if (duplicates.length) return { duplicates };

    // No await between reading and store.set, so two scans can't share an ID.
    const db = load(store);
    const now = new Date().toISOString();
    const book = {
      id: `${PREFIX[kind]}-${String(db.next).padStart(4, '0')}`,
      kind, isbn, authors: '', cover: null, ...found, ...fields, addedAt: now,
      ...(fields.lentTo && { lentAt: now }),
    };
    await store.set(KEY, { next: db.next + 1, items: [book, ...db.items] });
    emit('books');
    return { book };
  },

  'PATCH /api/books/:id': async ({ store, config, params, body, emit, fail }) => {
    const db = load(store);
    const old = db.items.find((b) => b.id === params.id);
    if (!old) fail(404, 'No such book');
    const book = { ...old, ...clean(body, old.kind, config, fail) };
    if ((book.lentTo || '') !== (old.lentTo || '')) book.lentAt = book.lentTo ? new Date().toISOString() : null;
    await store.set(KEY, { ...db, items: db.items.map((b) => (b === old ? book : b)) });
    emit('books');
    return { book };
  },

  'DELETE /api/books/:id': async ({ store, params, emit, fail }) => {
    const db = load(store);
    if (!db.items.some((b) => b.id === params.id)) fail(404, 'No such book');
    await store.set(KEY, { ...db, items: db.items.filter((b) => b.id !== params.id) });
    emit('books');
  },

  // Stickers for ?ids=BK-0001,BK-0002, or for every physical book without
  // one. The QR opens the book on a phone; the barcode is just the ID.
  'GET /api/books/labels': ({ store, url, fail }) => {
    const ids = url.searchParams.get('ids')?.split(',');
    const base = str(url.searchParams.get('base'), 200);
    if (!/^https?:\/\//i.test(base)) fail(400, 'base must be a web address');
    const books = load(store).items
      .filter((b) => (ids ? ids.includes(b.id) : b.kind === 'physical' && !b.stickeredAt))
      .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    const link = new URL(base);
    return {
      labels: books.map(({ id, title, authors }) => {
        link.searchParams.set('book', id);
        return { id, title, authors, qr: svg('qrcode', link.href), barcode: svg('code128', id, { height: 10 }) };
      }),
    };
  },

  'POST /api/books/stickered': async ({ store, body, emit, fail }) => {
    if (!Array.isArray(body.ids)) fail(400, 'ids must be a list');
    const db = load(store);
    const now = new Date().toISOString();
    await store.set(KEY, { ...db, items: db.items.map((b) => (body.ids.includes(b.id) ? { ...b, stickeredAt: now } : b)) });
    emit('books');
  },
};
