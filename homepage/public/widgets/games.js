// Family games: scoreboard, what was played and who won, and the collection.

import { photoField } from '/lib/photo-field.js';

const RECENT = 10;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export default function games(el, opts, ctx) {
  const { h, api, fmt, on, toast } = ctx;
  let db = { games: [], plays: [] };
  let showAll = false;

  el.append(h('style', {}, `
    .games { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 20px 28px; align-items: start; }
    .games h3 { margin: 0 0 8px; font-size: 17px; }
    .games-filters { display: flex; gap: 8px; margin-bottom: 4px; }
    .games-filters .field { min-width: 0; }
    .games-rank { flex: none; width: 28px; font-size: 20px; text-align: center; }
    .games-wins { flex: none; font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .games-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 0; border: 0; background: none; text-align: left; }
    .games-pic { flex: none; width: 52px; height: 52px; border-radius: 10px; object-fit: cover; background: var(--chip); display: grid; place-items: center; font-size: 24px; }
    .games-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
    .games-chips .btn[aria-pressed="true"] { background: var(--accent); color: var(--accent-text); }
  `));

  const select = (label, onChange) => h('select', { class: 'field', 'aria-label': label, onChange });
  const period = select('Period', drawScores);
  period.append(...Object.entries({ all: 'All time', year: 'This year', month: 'This month' }).map(([v, t]) => h('option', { value: v }, t)));
  const which = select('Game', drawScores);
  const scores = h('div');
  const recent = h('div');
  const shelf = h('div');
  el.append(h('div', { class: 'games' },
    h('section', {}, h('h3', {}, '🏆 Scoreboard'), h('div', { class: 'games-filters' }, period, which), scores),
    h('section', {}, h('h3', {}, 'Played'), recent),
    h('section', {}, h('h3', {}, 'Our games'), shelf)));

  const log = ctx.action('🏆 We played…', () => (db.games.length ? editPlay({}) : editGame({}, true)), 'Record a game you played');
  log.className = 'btn primary';
  ctx.action('+', () => editGame({}), 'Add a game');

  const game = (id) => db.games.find((g) => g.id === id);
  const byDate = () => db.plays.map((p, i) => [p, i]).sort(([a, i], [b, j]) => b.on.localeCompare(a.on) || j - i).map(([p]) => p);
  const pic = (g) => (g.photo ? h('img', { class: 'games-pic', src: `/photos/${g.photo}`, alt: '', loading: 'lazy' }) : h('span', { class: 'games-pic', 'aria-hidden': 'true' }, '🎲'));
  const times = (n) => (n === 1 ? 'once' : `${n} times`);

  function known() {
    const seen = new Map();
    for (const n of [...ctx.people.map((p) => p.name), ...byDate().flatMap((p) => p.players)]) if (!seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    return [...seen.values()];
  }

  function editGame(g, thenPlay) {
    const photo = photoField(ctx, g.photo);
    const name = h('input', { class: 'field', value: g.name || '', maxlength: 120, placeholder: 'e.g. Ticket to Ride' });
    const notes = h('textarea', { class: 'field', rows: 3, maxlength: 2000 }, g.notes || '');
    const plays = db.plays.filter((p) => p.gameId === g.id).length;
    const field = (label, input) => h('label', {}, h('span', { class: 'small muted' }, label), input);
    const dlg = ctx.dialog({
      title: g.id ? g.name : 'Add a game',
      sticky: true,
      body: h('form', { onSubmit: (e) => e.preventDefault() }, field('Name', name), photo.el, field('Notes', notes)),
      actions: [
        g.id && { label: 'Delete', danger: true, onClick: () => {
          askDelete(`Delete ${g.name}?`, plays ? `The ${plays === 1 ? 'game' : `${plays} games`} you played of it will go too, and come off the scoreboard.` : 'You haven\'t recorded playing it.', `/api/games/${g.id}`, dlg);
          return false;
        } },
        { label: 'Cancel' },
        { label: g.id ? 'Save' : 'Add', primary: true, onClick: async () => {
          const body = { name: name.value, notes: notes.value, photo: photo.value() };
          const saved = await api(g.id ? `/api/games/${g.id}` : '/api/games', { method: g.id ? 'PATCH' : 'POST', body });
          await load();
          if (thenPlay) editPlay({ gameId: saved.game.id });
        } },
      ].filter(Boolean),
    });
  }

  function editPlay(play) {
    const names = known();
    for (const p of play.players || []) if (!names.some((n) => same(n, p))) names.push(p);
    const played = new Set(names.filter((n) => play.players?.some((p) => same(p, n))));
    const won = new Set(names.filter((n) => play.winners?.some((p) => same(p, n))));
    const today = fmt.dayKey(new Date());
    const pick = h('select', { class: 'field' }, [...db.games].sort((a, b) => a.name.localeCompare(b.name)).map((g) => h('option', { value: g.id, selected: g.id === play.gameId }, g.name)));
    const date = h('input', { class: 'field', type: 'date', value: play.on || today, max: today });
    const notes = h('input', { class: 'field', value: play.notes || '', maxlength: 500, placeholder: 'Final score, funny moments…' });
    const who = h('div', { class: 'games-chips' });
    const winners = h('div', { class: 'games-chips' });
    const extra = h('input', { class: 'field', maxlength: 60, placeholder: 'Add a name', 'aria-label': 'Add a player', autocomplete: 'off', enterkeyhint: 'done',
      onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addName(); } } });

    // Adds the name in the box, if there is one.
    function addName() {
      const typed = extra.value.trim();
      extra.value = '';
      if (!typed) return;
      let name = names.find((n) => same(n, typed));
      if (!name) names.push(name = typed);
      played.add(name);
      draw();
    }
    const chip = (name, set, after) => h('button', { type: 'button', class: 'btn', 'aria-pressed': String(set.has(name)), onClick: () => {
      if (!set.delete(name)) set.add(name);
      after?.();
      draw();
    } }, name);
    function draw() {
      who.replaceChildren(...names.map((n) => chip(n, played, () => won.delete(n))));
      const list = names.filter((n) => played.has(n));
      winners.replaceChildren(...(list.length ? list.map((n) => chip(n, won)) : [h('span', { class: 'small muted' }, 'Pick who played first')]));
    }
    draw();

    const field = (label, input) => h('label', {}, h('span', { class: 'small muted' }, label), input);
    const group = (label, ...kids) => h('div', { role: 'group', 'aria-label': label }, h('span', { class: 'small muted' }, label), ...kids);
    const dlg = ctx.dialog({
      title: play.id ? 'Edit' : 'We played…',
      sticky: true,
      body: h('form', { onSubmit: (e) => e.preventDefault() },
        field('Game', pick), field('When', date),
        group('Who played?', who, h('div', { class: 'games-filters', style: { margin: '8px 0 0' } }, extra, h('button', { type: 'button', class: 'btn', onClick: addName }, 'Add'))),
        group('Who won? (none for a draw, everyone if you won together)', winners),
        field('Notes', notes)),
      actions: [
        play.id && { label: 'Delete', danger: true, onClick: () => { askDelete('Delete this game?', 'It will come off the scoreboard.', `/api/plays/${play.id}`, dlg); return false; } },
        { label: 'Cancel' },
        { label: 'Save', primary: true, onClick: async () => {
          addName();
          const body = { gameId: pick.value, on: date.value, players: [...played], winners: [...won], notes: notes.value };
          await api(play.id ? `/api/plays/${play.id}` : '/api/plays', { method: play.id ? 'PATCH' : 'POST', body });
          if (!play.id && won.size) toast(`🏆 ${[...won].join(' and ')}!`);
          load();
        } },
      ].filter(Boolean),
    });
  }

  function askDelete(title, text, path, parent) {
    ctx.dialog({ title, body: h('p', {}, text), actions: [{ label: 'Cancel' }, { label: 'Delete', danger: true, onClick: async () => {
      await api(path, { method: 'DELETE' });
      parent.close();
      load();
    } }] });
  }

  function drawScores() {
    const from = { all: '', year: fmt.dayKey(new Date()).slice(0, 4), month: fmt.dayKey(new Date()).slice(0, 7) }[period.value];
    const table = new Map();
    for (const p of db.plays) {
      if (!p.on.startsWith(from) || (which.value && p.gameId !== which.value)) continue;
      for (const n of p.players) {
        const row = table.get(n.toLowerCase()) || { name: n, wins: 0, plays: 0 };
        row.plays += 1;
        if (p.winners.includes(n)) row.wins += 1;
        table.set(n.toLowerCase(), row);
      }
    }
    const rows = [...table.values()].sort((a, b) => b.wins - a.wins || a.plays - b.plays || a.name.localeCompare(b.name));
    scores.replaceChildren(...rows.map((r) => {
      const rank = rows.filter((o) => o.wins > r.wins).length; // equal wins share a medal
      return h('div', { class: 'row' },
        h('span', { class: 'games-rank' }, (r.wins && ['🥇', '🥈', '🥉'][rank]) || rank + 1),
        h('div', { class: 'label' }, h('div', {}, r.name), h('div', { class: 'small muted' }, `played ${times(r.plays)}, won ${Math.round(100 * r.wins / r.plays)}%`)),
        h('span', { class: 'games-wins' }, `${r.wins} ${r.wins === 1 ? 'win' : 'wins'}`));
    }));
    if (!rows.length) scores.append(h('p', { class: 'empty' }, db.plays.length ? 'Nothing played in this view.' : 'Play something and record who won.'));
  }

  function draw() {
    const chosen = which.value;
    const sorted = [...db.games].sort((a, b) => a.name.localeCompare(b.name));
    which.replaceChildren(h('option', { value: '' }, 'Every game'), ...sorted.map((g) => h('option', { value: g.id }, g.name)));
    which.value = game(chosen) ? chosen : '';
    drawScores();

    const plays = byDate();
    recent.replaceChildren(...plays.slice(0, showAll ? undefined : RECENT).map((p) => h('div', { class: 'row' },
      h('button', { type: 'button', class: 'games-open', onClick: () => editPlay(p) }, pic(game(p.gameId)),
        h('span', { class: 'label' },
          h('div', {}, game(p.gameId).name),
          h('div', { class: 'small' }, p.winners.length ? `🏆 ${p.winners.join(', ')}` : 'No winner'),
          h('div', { class: 'small muted' }, [fmt.dayLabel(p.on, { day: 'numeric', month: 'short', year: 'numeric' }), p.players.join(', '), p.notes].filter(Boolean).join(' · ')))))));
    if (!plays.length) recent.append(h('p', { class: 'empty' }, 'No games recorded yet.'));
    if (plays.length > RECENT && !showAll) recent.append(h('button', { type: 'button', class: 'btn', onClick: () => { showAll = true; draw(); } }, `Show all ${plays.length}`));

    shelf.replaceChildren(...sorted.map((g) => {
      const mine = plays.filter((p) => p.gameId === g.id);
      return h('div', { class: 'row' },
        h('button', { type: 'button', class: 'games-open', onClick: () => editGame(g) }, pic(g),
          h('span', { class: 'label' }, h('div', {}, g.name),
            h('div', { class: 'small muted' }, mine.length ? `played ${times(mine.length)} · last: ${fmt.dayLabel(mine[0].on, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'not played yet'))),
        h('button', { type: 'button', class: 'btn', 'aria-label': `We played ${g.name}`, onClick: () => editPlay({ gameId: g.id }) }, 'Played'));
    }));
    if (!sorted.length) shelf.append(h('p', { class: 'empty' }, 'Tap + to add your first game.'));
  }

  async function load() {
    try {
      db = await api('/api/games');
      draw();
    } catch (err) {
      scores.replaceChildren(h('p', { class: 'card-error' }, err.message));
    }
  }
  load();
  on('games', load);
}
