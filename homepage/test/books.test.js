import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { isbn13 } from '../server/books.js';

const LOTR = '9780261103573';
const UNKNOWN = '9780306406157';
let library, app, json;

before(async () => {
  // Fake Open Library that knows one book.
  library = http.createServer((req, res) => {
    res.end(JSON.stringify(req.url.includes(LOTR) ? {
      [`ISBN:${LOTR}`]: { title: 'The Fellowship of the Ring', authors: [{ name: 'J.R.R. Tolkien' }], cover: { medium: 'https://covers.example/1.jpg' } },
    } : {}));
  });
  await new Promise((r) => library.listen(0, '127.0.0.1', r));
  app = await startServer(`
rooms: [Kitchen]
books: { lookup: 'http://127.0.0.1:${library.address().port}' }
pages: [{ title: Books, widgets: [{ type: books }] }]
`);
  json = app.json;
});
after(async () => { await app?.stop(); library?.close(); });

const post = (body) => json('/api/books', { method: 'POST', body });
const all = async () => (await json('/api/books')).body.books;

test('ISBN checks', () => {
  assert.equal(isbn13('0-306-40615-2'), UNKNOWN);
  assert.equal(isbn13('080442957X'), '9780804429573');
  assert.equal(isbn13(`${LOTR}51299`), LOTR); // price add-on
  assert.equal(isbn13('9780261103574'), null); // wrong check digit
  assert.equal(isbn13('5000159484695'), null); // a chocolate bar
});

test('scan, duplicate, lend, sticker and delete', async () => {
  // The same book scanned twice at once is added once.
  const twice = await Promise.all([post({ isbn: LOTR, room: 'Kitchen', shelf: 'Top' }), post({ isbn: LOTR })]);
  assert.equal(twice.filter((r) => r.body.duplicates).length, 1);
  let [book] = await all();
  assert.equal(book.id, 'BK-0001');
  assert.equal(book.authors, 'J.R.R. Tolkien');

  assert.equal((await post({ isbn: LOTR, copy: true })).body.book.id, 'BK-0002');
  assert.equal((await post({ isbn: UNKNOWN })).status, 404);
  assert.equal((await post({ isbn: UNKNOWN, title: 'Typed in' })).body.book.id, 'BK-0003');
  assert.equal((await post({ isbn: '123' })).status, 400);
  assert.equal((await post({ title: ' ' })).status, 400);
  assert.equal((await post({ title: 'x', kind: 'constructor' })).status, 400);

  const patch = (id, body) => json(`/api/books/${id}`, { method: 'PATCH', body });
  ({ body: { book } } = await patch('BK-0001', { lentTo: 'Gran' }));
  assert.ok(book.lentAt);
  ({ body: { book } } = await patch('BK-0001', { lentTo: '' }));
  assert.equal(book.lentAt, null);

  const labels = async (q = '') => (await json(`/api/books/labels?base=${encodeURIComponent('http://house:9090/#/books')}${q}`)).body.labels;
  assert.deepEqual((await labels()).map((l) => l.id), ['BK-0001', 'BK-0002', 'BK-0003']);
  await json('/api/books/stickered', { method: 'POST', body: { ids: ['BK-0001', 'BK-0002'] } });
  assert.deepEqual((await labels()).map((l) => l.id), ['BK-0003']);
  const [again] = await labels('&ids=BK-0001'); // reprint
  assert.match(again.qr, /^<svg/);
  assert.match(again.barcode, /^<svg/);

  // A deleted number is never given out again.
  await json('/api/books/BK-0003', { method: 'DELETE' });
  assert.equal((await post({ title: 'Next' })).body.book.id, 'BK-0004');
  assert.equal((await patch('BK-0003', { title: 'x' })).status, 404);
});

test('digital books have a link and no sticker', async () => {
  const { body: { book } } = await post({ kind: 'ebook', title: 'On the Kindle', url: 'https://books.example/1', room: 'Kitchen' });
  assert.match(book.id, /^EB-\d{4}$/);
  assert.equal(book.room, undefined);
  assert.equal((await post({ kind: 'ebook', title: 'x', url: 'javascript:alert(1)' })).status, 400);
  const { labels } = (await json('/api/books/labels?base=http://house')).body;
  assert.ok(!labels.some((l) => l.id === book.id));
});
