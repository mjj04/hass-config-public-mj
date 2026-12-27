// Ideas board, built around finishing things. New ideas are quick to jot
// down; starting one needs a first step, and asks before you have too many on
// the go.
// Options: limit (projects on the go before it asks, default 2)
//          stale (days without progress before it nudges, default 14)

import { photoField } from '/lib/photo-field.js';

export default function ideas(el, opts, ctx) {
  const { h, api, fmt, on, toast } = ctx;
  const { limit = 2, stale = 14 } = opts;
  let all = [];

  el.append(h('style', {}, `
    .ideas-add { display: flex; gap: 8px; margin-bottom: 16px; }
    .ideas { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 20px 28px; align-items: start; }
    .ideas h3 { margin: 0 0 8px; font-size: 17px; }
    .ideas-card { border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin-bottom: 12px; }
    .ideas-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; width: 100%; padding: 0; border: 0; background: none; text-align: left; }
    .ideas-pic { flex: none; width: 52px; height: 52px; border-radius: 10px; object-fit: cover; }
    .ideas-title { font-weight: 700; font-size: 18px; }
    .ideas-card .bar { margin: 10px 0 4px; }
    .ideas-card .bar > span { background: var(--ok); }
    .ideas-nudge { color: var(--warn); margin: 8px 0 0; }
    .ideas-buttons { display: flex; gap: 8px; margin-top: 12px; }
    .ideas-step { display: flex; gap: 8px; margin-top: 6px; }
    .ideas-step .field { min-width: 0; }
  `));

  const box = h('input', { class: 'field', placeholder: 'Got an idea? Jot it down…', 'aria-label': 'New idea', maxlength: 120, autocomplete: 'off', enterkeyhint: 'done' });
  const problem = h('p', { class: 'card-error', role: 'alert', hidden: true });
  const board = h('div', { class: 'ideas' });
  el.append(h('form', { class: 'ideas-add', onSubmit: (e) => { e.preventDefault(); attempt(async () => {
    if (!box.value.trim()) return;
    await api('/api/ideas', { method: 'POST', body: { title: box.value } });
    box.value = '';
  }); } }, box, h('button', { type: 'submit', class: 'btn primary' }, 'Add')), problem, board);

  // Runs a change, then redraws; says so if it didn't work.
  async function attempt(fn) {
    problem.hidden = true;
    try {
      await fn();
      await load();
    } catch (err) {
      problem.textContent = err.message;
      problem.hidden = false;
    }
  }
  const patch = (idea, body) => api(`/api/ideas/${idea.id}`, { method: 'PATCH', body });

  function start(idea) {
    const going = all.filter((i) => i.status === 'doing');
    if (going.length < limit) return edit(idea, 'doing');
    ctx.dialog({
      title: `You already have ${going.length} on the go`,
      body: h('div', {}, h('p', {}, going.map((i) => i.title).join(', ')), h('p', { class: 'muted' }, 'Finish or park one first? This idea will still be here.')),
      actions: [{ label: 'Start anyway', onClick: () => edit(idea, 'doing') }, { label: 'Keep it for later', primary: true }],
    });
  }

  function finish(idea) {
    const photo = photoField(ctx, idea.photo);
    const left = idea.steps.filter((s) => !s.done).length;
    ctx.dialog({
      title: `Finished ${idea.title}?`,
      sticky: true,
      body: h('div', {},
        idea.goal && h('p', {}, `You said it's finished when: ${idea.goal}`),
        left > 0 && h('p', { class: 'muted' }, `${left} ${left === 1 ? 'step isn\'t' : 'steps aren\'t'} ticked. That's fine if you don't need ${left === 1 ? 'it' : 'them'}.`),
        h('p', {}, 'Add a photo of what you made:'), photo.el),
      actions: [{ label: 'Not yet' }, { label: '🎉 Finished!', primary: true, onClick: async () => {
        await patch(idea, { status: 'done', photo: photo.value() });
        toast(`🎉 You finished ${idea.title}!`);
        load();
      } }],
    });
  }

  // startAs: the status to move to when it is saved.
  function edit(idea, startAs) {
    const photo = photoField(ctx, idea.photo);
    const input = (value, attrs) => h('input', { class: 'field', value: value || '', autocomplete: 'off', ...attrs });
    const field = (label, i) => h('label', {}, h('span', { class: 'small muted' }, label), i);
    const title = input(idea.title, { maxlength: 120 });
    const goal = input(idea.goal, { maxlength: 300, placeholder: 'e.g. a marble gets from top to bottom' });
    const who = input(idea.who, { maxlength: 120 });
    const notes = h('textarea', { class: 'field', rows: 3, maxlength: 5000 }, idea.notes);
    const steps = h('div');
    const addStep = (step, focus) => {
      const text = input(step.text, { maxlength: 200, 'data-id': step.id, 'aria-label': 'Step', placeholder: 'Something you can do in one go', enterkeyhint: 'next',
        onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addStep({}, true); } } });
      const row = h('div', { class: 'ideas-step' }, text, h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Remove this step', onClick: () => row.remove() }, '×'));
      steps.append(row);
      if (focus) text.focus();
    };
    idea.steps.forEach((s) => addStep(s));
    if (!idea.steps.length) addStep({});

    const dlg = ctx.dialog({
      title: startAs ? `Start ${idea.title}` : idea.title,
      sticky: true,
      body: h('form', { onSubmit: (e) => e.preventDefault() },
        !startAs && field('Idea', title),
        field('It\'s finished when…', goal),
        h('div', { role: 'group', 'aria-label': 'Small steps' }, h('span', { class: 'small muted' }, 'Small steps'), steps,
          h('button', { type: 'button', class: 'btn', style: { marginTop: '8px' }, onClick: () => addStep({}, true) }, '+ Step')),
        field('Who\'s doing it', who),
        !startAs && [field('Notes', notes), photo.el]),
      actions: [
        !startAs && { label: 'Delete', danger: true, onClick: () => { askDelete(idea, dlg); return false; } },
        { label: 'Cancel' },
        { label: startAs ? 'Start' : 'Save', primary: true, onClick: async () => {
          const list = [...steps.querySelectorAll('input')].map((i) => ({ id: i.dataset.id, text: i.value }));
          if (startAs && !list.some((s) => s.text.trim())) throw new Error('Add one small first step, so you know where to begin.');
          await patch(idea, { goal: goal.value, who: who.value, steps: list, ...(startAs ? { status: startAs } : { title: title.value, notes: notes.value, photo: photo.value() }) });
          load();
        } },
      ].filter(Boolean),
    });
  }

  function askDelete(idea, parent) {
    ctx.dialog({ title: `Delete ${idea.title}?`, body: h('p', {}, 'This can\'t be undone. If you might come back to it, park it instead.'), actions: [{ label: 'Cancel' }, { label: 'Delete', danger: true, onClick: async () => {
      await api(`/api/ideas/${idea.id}`, { method: 'DELETE' });
      parent.close();
      load();
    } }] });
  }

  const pic = (idea) => idea.photo && h('img', { class: 'ideas-pic', src: `/photos/${idea.photo}`, alt: '', loading: 'lazy' });

  function project(idea) {
    const done = idea.steps.filter((s) => s.done).length;
    const ready = idea.steps.length > 0 && done === idea.steps.length;
    const next = idea.steps.find((s) => !s.done);
    const days = Math.floor((Date.now() - new Date(idea.touchedAt)) / 86_400_000);
    const button = (label, primary, onClick) => h('button', { type: 'button', class: `btn${primary ? ' primary' : ''}`, onClick }, label);
    return h('div', { class: 'ideas-card' },
      h('button', { type: 'button', class: 'ideas-open', 'aria-label': `Edit ${idea.title}`, onClick: () => edit(idea) }, pic(idea),
        h('span', { class: 'label' }, h('div', { class: 'ideas-title' }, idea.title),
          h('div', { class: 'small muted' }, [idea.who, `started ${fmt.since(idea.startedAt)}`].filter(Boolean).join(' · ')))),
      idea.goal && h('div', { class: 'small', style: { marginTop: '8px' } }, `🎯 ${idea.goal}`),
      idea.steps.length > 0 && [
        h('div', { class: 'bar' }, h('span', { style: { width: `${100 * done / idea.steps.length}%` } })),
        h('div', { class: 'small muted' }, `${done} of ${idea.steps.length} steps done`)],
      idea.steps.map((s) => {
        const toggle = () => attempt(() => api(`/api/ideas/${idea.id}/steps/${s.id}`, { method: 'POST', body: { done: !s.done } }));
        return h('div', { class: `row${s.done ? ' done' : ''}` },
          h('button', { type: 'button', class: `check${s.done ? ' on' : ''}`, 'aria-label': `${s.text}: ${s.done ? 'done' : 'not done'}`, onClick: toggle }),
          h('span', { class: 'label strike', onClick: toggle }, s.text),
          s === next && h('span', { class: 'small muted' }, 'next'));
      }),
      ready && h('p', { class: 'small', style: { margin: '8px 0 0' } }, 'Every step is done. Is it finished?'),
      !ready && days >= stale && h('p', { class: 'small ideas-nudge' }, `Nothing done for ${days} days. Do one small step, or park it.`),
      h('div', { class: 'ideas-buttons' }, button('🎉 Finish', ready, () => finish(idea)), button('Park', false, () => attempt(() => patch(idea, { status: 'parked' })))));
  }

  const waiting = (idea) => h('div', { class: 'row' },
    h('button', { type: 'button', class: 'ideas-open', onClick: () => edit(idea) }, pic(idea),
      h('span', { class: 'label' }, h('div', {}, idea.title),
        h('div', { class: 'small muted' }, [idea.who, idea.steps.length > 0 && `${idea.steps.filter((s) => s.done).length} of ${idea.steps.length} steps done`].filter(Boolean).join(' · ')))),
    h('button', { type: 'button', class: 'btn', 'aria-label': `Start ${idea.title}`, onClick: () => start(idea) }, 'Start'));

  const finished = (idea) => h('div', { class: 'row' }, h('button', { type: 'button', class: 'ideas-open', onClick: () => edit(idea) },
    pic(idea) || h('span', { style: { fontSize: '28px' }, 'aria-hidden': 'true' }, '🎉'),
    h('span', { class: 'label' }, h('div', {}, idea.title), h('div', { class: 'small muted' }, [idea.who, fmt.date(idea.finishedAt, { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')))));

  function draw() {
    const of = (status) => all.filter((i) => i.status === status);
    const section = (title, list, row, empty) => h('section', {}, h('h3', {}, title), list.length ? list.map(row) : h('p', { class: 'empty' }, empty));
    const parked = of('parked');
    const done = of('done').sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
    board.replaceChildren(
      section('🔨 On the go', of('doing'), project, 'Nothing on the go. Pick an idea and start it.'),
      h('div', {}, section('💡 Ideas', of('idea'), waiting, 'Jot down the first one above.'),
        parked.length > 0 && h('div', { style: { marginTop: '20px' } }, section('🅿️ Parked', parked, waiting))),
      section(`🎉 Finished${done.length ? ` (${done.length})` : ''}`, done, finished, 'Your first finished project will go here.'));
  }

  async function load() {
    try {
      ({ ideas: all } = await api('/api/ideas'));
      draw();
    } catch (err) {
      board.replaceChildren(h('p', { class: 'card-error' }, err.message));
    }
  }
  load();
  on('ideas', load);
}
