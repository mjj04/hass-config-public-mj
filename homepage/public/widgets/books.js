// Book inventory. One box does everything: scan an ISBN to add the book,
// scan one of our stickers to open it, or type to search.
// Options: label: { w, h (mm), code: both | qr | barcode }
//          url: homepage address to put in sticker QR codes (default: the
//               address this page was opened at)

const KINDS = { physical: 'Physical', ebook: 'Ebook', audiobook: 'Audiobook' };
const ICON = { physical: '📖', ebook: '📱', audiobook: '🎧' };
const FILTERS = {
  all: ['All books', () => true],
  physical: ['Physical', (b) => b.kind === 'physical'],
  digital: ['Digital', (b) => b.kind !== 'physical'],
  unread: ['Not read yet', (b) => !b.reads?.length],
  lent: ['Lent out', (b) => b.lentTo],
  sticker: ['Needs a sticker', needsSticker],
};
const MAX_ROWS = 200;

// Where scanned books go. Kept while you look at other pages.
const target = { kind: 'physical', owner: '', room: '', shelf: '' };

const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();
// Filters for one person, offered for every name in use.
const PERSON = {
  owner: ['Belongs to', (b, name) => same(b.owner, name)],
  read: ['Read by', (b, name) => b.reads?.some((r) => same(r.by, name))],
  unread: ['Not read by', (b, name) => !b.reads?.some((r) => same(r.by, name))],
};
const ukDate = (iso) => (iso || '').split('-').reverse().join('/'); // 2019-12-25 -> 25/12/2019, 2019 -> 2019
const readers = (b) => [...new Set((b.reads || []).map((r) => r.by))].join(', ');

function needsSticker(b) { return b.kind === 'physical' && !b.stickeredAt; }

// "BK-0012", "bk12" or a sticker's web address -> "BK-0012".
function stickerId(text) {
  const m = /(?:^|[?&]book=)(BK|EB|AB)-?(\d+)(?=$|[#&])/i.exec(text);
  return m && `${m[1].toUpperCase()}-${m[2].padStart(4, '0')}`;
}

const looksLikeIsbn = (text) => /^(\d{9}[\dX]|97[89]\d{10}(\d{2}|\d{5})?)$/i.test(text.replace(/[\s-]/g, ''));

let zxing;
async function loadZxing() {
  const lib = await import('/vendor/zxing-wasm/dist/es/reader/index.js');
  // Without this it would download the .wasm from a public CDN.
  lib.prepareZXingModule({ overrides: { locateFile: (name) => `/vendor/zxing-wasm/dist/reader/${name}` } });
  return lib;
}

// The ISBN barcodes in a photo, read on this device. Works on a plain http
// page, where browsers don't allow live video from the camera.
async function isbnsInPhoto(file) {
  zxing ??= await loadZxing();
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(image.width, image.height)); // phone photos are far bigger than needed
  const w = image.width * scale;
  const ht = image.height * scale;
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d', { willReadFrequently: true });
  try {
    // It reads along straight lines, so a tilted barcode needs the photo turned.
    for (const degrees of [0, -15, 15, -30, 30, 45]) {
      const a = degrees * Math.PI / 180;
      const [cos, sin] = [Math.cos(a), Math.abs(Math.sin(a))];
      canvas.width = Math.ceil(w * cos + ht * sin);
      canvas.height = Math.ceil(ht * cos + w * sin);
      g.translate(canvas.width / 2, canvas.height / 2);
      g.rotate(a);
      g.drawImage(image, -w / 2, -ht / 2, w, ht);
      const found = await zxing.readBarcodes(g.getImageData(0, 0, canvas.width, canvas.height), { formats: ['EAN13'] });
      const isbns = found.filter((b) => b.isValid).map((b) => b.text).filter(looksLikeIsbn);
      if (isbns.length) return [...new Set(isbns)];
    }
    return [];
  } finally {
    image.close();
  }
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return `"${(/^[=+@-]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; // the ' stops Excel running it as a formula
};

export default function books(el, opts, ctx) {
  const { h, api, fmt, on, toast } = ctx;
  let all = [];
  const fine = matchMedia('(pointer: fine)').matches; // no pop-up keyboard to worry about

  el.append(h('style', {}, `
    .books-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    .books-bar .field { width: auto; flex: 1 1 130px; min-width: 0; }
    .books-bar .scan { flex: 3 1 260px; }
    .books-cover { flex: none; width: 36px; height: 52px; border-radius: 4px; object-fit: cover; background: var(--chip); display: grid; place-items: center; }
    .books-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 0; border: 0; background: none; text-align: left; }
    .books-id { flex: none; font-weight: 700; font-variant-numeric: tabular-nums; }
    .books-read { display: flex; gap: 8px; margin-top: 6px; }
    .books-read .field { flex: 1 1 0; min-width: 0; }
    .books-notice { background: var(--chip); border-radius: 12px; padding: 6px 12px; margin-bottom: 6px; flex-wrap: wrap; }
    .books-notice .label { flex: 1 1 200px; }
  `));

  const scan = h('input', { class: 'field scan', type: 'search', placeholder: 'Scan a book or sticker, or search…', 'aria-label': 'Scan or search', autocomplete: 'off', enterkeyhint: 'go', onInput: draw });
  const select = (label, entries, value, onChange) => h('select', { class: 'field', 'aria-label': label, onChange: (e) => onChange(e.target.value) },
    entries.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
  const roomOptions = [['', 'No room'], ...ctx.rooms.map((r) => [r.id, r.name])];

  const names = h('datalist', { id: 'books-names' });
  const owner = h('input', { class: 'field', placeholder: 'Owner', 'aria-label': 'Owner of new books', maxlength: 60, list: 'books-names', autocomplete: 'off', value: target.owner, onInput: (e) => { target.owner = e.target.value; } });
  const room = select('Room for new books', roomOptions, target.room, (v) => { target.room = v; });
  const shelf = h('input', { class: 'field', placeholder: 'Shelf', 'aria-label': 'Shelf for new books', maxlength: 60, value: target.shelf, onInput: (e) => { target.shelf = e.target.value; } });
  const showPlace = () => { room.hidden = shelf.hidden = target.kind !== 'physical'; };
  const kind = select('Kind of new books', Object.entries(KINDS), target.kind, (v) => { target.kind = v; showPlace(); });
  const filter = select('Show', [], '', draw);
  showPlace();

  const notices = h('div', { role: 'status' });
  const rows = h('div');
  el.append(
    h('form', { class: 'books-bar', onSubmit: submit }, scan, kind, owner, room, shelf, filter,
      h('button', { type: 'submit', hidden: true })), // without one, Enter does nothing in a form with two text boxes
    names, notices, rows);
  const photo = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onChange: addPhoto });
  el.append(photo);
  ctx.action('📷', () => photo.click(), 'Add a book from a photo of its barcode');
  ctx.action('+', () => edit({ ...target }), 'Add a book by hand');
  ctx.action('🏷️', () => {
    if (all.some(needsSticker)) openLabels();
    else toast('Every book has a sticker');
  }, 'Print stickers for new books');
  ctx.action('⤓', exportCsv, 'Download as CSV');

  function submit(e) {
    e.preventDefault();
    const text = scan.value.trim();
    const id = stickerId(text);
    if (!id && !looksLikeIsbn(text)) return scan.select(); // a search, already showing; the next scan replaces it
    scan.value = '';
    draw();
    if (!id) return add({ ...target, isbn: text });
    openId(id);
  }

  async function addPhoto() {
    const [file] = photo.files;
    if (!file) return;
    toast('Reading the barcode…');
    try {
      const isbns = await isbnsInPhoto(file);
      if (!isbns.length) notice('No ISBN barcode found in that photo. Fill most of the picture with the barcode, in good light.', 'Try again', () => photo.click());
      for (const isbn of isbns) await add({ ...target, isbn });
    } catch (err) {
      console.error(err);
      notice(`Could not read that photo (${err.message}).`);
    } finally {
      photo.value = ''; // so the same photo can be picked again
    }
  }

  function openId(id) {
    const book = all.find((b) => b.id === id);
    if (book) edit(book);
    else notice(`${id} is not in the inventory.`);
  }

  // Problems wait in a list instead of a pop-up, so a run of scans is never
  // typed into a dialog.
  function notice(text, label, fn) {
    const n = h('div', { class: 'row books-notice' }, h('span', { class: 'label' }, text),
      label && h('button', { type: 'button', class: 'btn primary', onClick: () => { n.remove(); fn(); } }, label),
      h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Dismiss', onClick: () => n.remove() }, '×'));
    notices.prepend(n);
  }

  async function add(body) {
    try {
      const { book, duplicates } = await api('/api/books', { method: 'POST', body });
      if (duplicates) {
        notice(`You already have ${duplicates[0].title} (${duplicates.map((b) => b.id).join(', ')}).`,
          'Add another copy', () => add({ ...body, title: duplicates[0].title, authors: duplicates[0].authors, copy: true }));
      } else {
        toast(`${book.id} · ${book.title}`);
        load();
      }
    } catch (err) {
      const isbn = err.message === 'Not a valid ISBN' ? null : body.isbn; // a misread can't be saved
      notice(`${body.isbn}: ${err.message}.`, 'Type it in', () => edit({ ...body, isbn }));
    }
  }

  function edit(book) {
    const isNew = !book.id;
    const physical = book.kind === 'physical';
    const field = (label, input) => h('label', {}, h('span', { class: 'small muted' }, label), input);
    const text = (name, max, attrs) => h('input', { class: 'field', name, value: book[name] || '', maxlength: max, ...attrs });
    const reads = h('div');
    const addRead = (by, on, focus) => {
      const who = h('input', { class: 'field', value: by, maxlength: 60, list: 'books-names', autocomplete: 'off', placeholder: 'Who', 'aria-label': 'Who read it' });
      const row = h('div', { class: 'books-read' }, who,
        h('input', { class: 'field', value: ukDate(on), maxlength: 20, autocomplete: 'off', placeholder: 'When, e.g. 2019', 'aria-label': 'When they read it: a date, month/year or year' }),
        h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Remove this reading', onClick: () => row.remove() }, '×'));
      reads.append(row);
      if (focus) who.focus();
    };
    (book.reads || []).forEach((r) => addRead(r.by, r.on));

    const form = h('form', { onSubmit: (e) => e.preventDefault() },
      field('Title', text('title', 200)),
      field('Author', text('authors', 200)),
      field('Belongs to', text('owner', 60, { list: 'books-names', autocomplete: 'off' })),
      h('div', { role: 'group', 'aria-label': 'Read by' }, h('span', { class: 'small muted' }, 'Read by'), reads,
        h('div', { class: 'books-read' },
          h('button', { type: 'button', class: 'btn', onClick: () => addRead('', fmt.dayKey(new Date()), true) }, '+ Finished today'),
          h('button', { type: 'button', class: 'btn', onClick: () => addRead('', '', true) }, '+ Read before'))),
      field('Notes', h('textarea', { class: 'field', name: 'notes', rows: 4, maxlength: 5000 }, book.notes || '')),
      physical ? [
        field('Room', h('select', { class: 'field', name: 'room' }, roomOptions.map(([v, t]) => h('option', { value: v, selected: v === (book.room || '') }, t)))),
        field('Shelf', text('shelf', 60)),
        !isNew && field(book.lentTo ? `Lent to (since ${fmt.since(book.lentAt)}, clear when it's back)` : 'Lent to', text('lentTo', 60, { placeholder: 'At home' })),
      ] : field('Link', text('url', 500, { type: 'url', placeholder: 'https://…' })),
      book.url && h('a', { href: book.url, target: '_blank', rel: 'noopener' }, 'Open the book'),
      h('div', { class: 'small muted' }, [KINDS[book.kind], book.isbn && `ISBN ${book.isbn}`, book.addedAt && `added ${fmt.since(book.addedAt)}`].filter(Boolean).join(' · ')));

    const dlg = ctx.dialog({
      title: isNew ? 'Add a book' : book.id,
      body: form,
      sticky: true,
      actions: [
        !isNew && { label: 'Delete', danger: true, onClick: () => { askDelete(book, dlg); return false; } },
        !isNew && physical && { label: 'Sticker', onClick: () => openLabels(book.id) },
        { label: 'Cancel' },
        { label: isNew ? 'Add' : 'Save', primary: true, onClick: async () => {
          const values = Object.fromEntries(new FormData(form));
          values.reads = [...reads.children].map((row) => [...row.querySelectorAll('input')].map((i) => i.value.trim()))
            .filter(([by, on]) => by || on).map(([by, on]) => ({ by, on }));
          // Already typed in by hand, so skip the "you have this" check.
          if (isNew) await api('/api/books', { method: 'POST', body: { kind: book.kind, isbn: book.isbn, ...values, copy: true } });
          else await api(`/api/books/${book.id}`, { method: 'PATCH', body: values });
          load();
        } },
      ].filter(Boolean),
    });
    dlg.addEventListener('close', () => { if (fine) scan.focus(); });
  }

  function askDelete(book, parent) {
    ctx.dialog({
      title: `Delete ${book.id}?`,
      body: h('p', {}, `${book.title} will be removed. Its number won't be used again.`),
      actions: [{ label: 'Cancel' }, { label: 'Delete', danger: true, onClick: async () => {
        await api(`/api/books/${book.id}`, { method: 'DELETE' });
        parent.close();
        load();
      } }],
    });
  }

  function openLabels(id) {
    const { w = 50, h: height = 30, code = 'both' } = opts.label || {};
    const base = `${opts.url || location.origin}/${location.hash}`;
    const q = new URLSearchParams({ w, h: height, code, base, ...(id && { ids: id }) });
    window.open(`/labels.html?${q}`, '_blank');
  }

  function exportCsv() {
    const cols = ['id', 'title', 'authors', 'owner', 'readBy', 'notes', 'kind', 'isbn', 'room', 'shelf', 'lentTo', 'url', 'addedAt'];
    const readBy = (b) => (b.reads || []).map((r) => r.by + (r.on ? ` (${ukDate(r.on)})` : '')).join('; ');
    const lines = [cols, ...all.map((b) => cols.map((c) => (c === 'readBy' ? readBy(b) : b[c])))].map((r) => r.map(csvCell).join(','));
    const url = URL.createObjectURL(new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv' }));
    h('a', { href: url, download: 'books.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Every name in use, once each, for the suggestions and the filter.
  function drawNames() {
    const seen = new Map();
    for (const n of [...ctx.people.map((p) => p.name), ...all.flatMap((b) => [b.owner, ...(b.reads || []).map((r) => r.by)])]) {
      if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    }
    const people = [...seen.values()].sort((a, b) => a.localeCompare(b));
    names.replaceChildren(...people.map((n) => h('option', { value: n })));
    const chosen = filter.value;
    filter.replaceChildren(
      ...Object.entries(FILTERS).map(([k, [t]]) => h('option', { value: k }, t)),
      ...people.map((n) => h('optgroup', { label: n }, Object.entries(PERSON).map(([k, [t]]) => h('option', { value: `${k}:${n}` }, `${t} ${n}`)))));
    filter.value = chosen;
    if (!filter.value) filter.value = 'all';
  }

  function draw() {
    const [, by, name] = /^(\w+):(.*)$/s.exec(filter.value) || [];
    const wantedBook = by ? (b) => PERSON[by][1](b, name) : FILTERS[filter.value]?.[1] || (() => true);
    const words = scan.value.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = all.filter(wantedBook).filter((b) => {
      const hay = [b.id, b.title, b.authors, b.isbn, b.shelf, b.lentTo, b.owner, readers(b), b.notes, ctx.room(b.room)?.name].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    rows.replaceChildren(
      h('div', { class: 'small muted' }, `${shown.length} of ${all.length} books`),
      ...shown.slice(0, MAX_ROWS).map((b) => {
        const place = b.lentTo ? `Lent to ${b.lentTo}` : [ctx.room(b.room)?.name || b.room, b.shelf].filter(Boolean).join(', ');
        return h('div', { class: 'row' }, h('button', { type: 'button', class: 'books-open', onClick: () => edit(b) },
          b.cover ? h('img', { class: 'books-cover', src: b.cover, alt: '', loading: 'lazy' }) : h('span', { class: 'books-cover', 'aria-hidden': 'true' }, ICON[b.kind]),
          h('span', { class: 'label' }, h('div', {}, b.title),
            h('div', { class: 'small muted' }, [b.authors, b.kind !== 'physical' && KINDS[b.kind], b.owner && `belongs to ${b.owner}`, b.reads?.length && `read by ${readers(b)}`, place, needsSticker(b) && 'needs a sticker'].filter(Boolean).join(' · '))),
          h('span', { class: 'books-id' }, b.id)));
      }),
      shown.length > MAX_ROWS ? h('p', { class: 'empty' }, `Showing the first ${MAX_ROWS}. Search to find the rest.`) : '',
      all.length ? '' : h('p', { class: 'empty' }, 'No books yet. Scan the barcode on the back of one to start.'));
  }

  async function load() {
    try {
      ({ books: all } = await api('/api/books'));
      drawNames();
      draw();
    } catch (err) {
      rows.replaceChildren(h('p', { class: 'card-error' }, err.message));
    }
  }

  // Opened from a sticker's QR code: /?book=BK-0001
  const wanted = stickerId(location.search);
  load().then(() => {
    if (fine) scan.focus();
    if (!wanted) return;
    history.replaceState(null, '', `/${location.hash}`);
    openId(wanted);
  });
  on('books', load);
}
