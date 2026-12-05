// Topics: search, unit filter, tier and status chips; cards grouped by unit.
import {h, icon, clear, fmtDur, STATUS, uiPrefs, plural} from '../ui.js';
import {COURSES, courseTopics, courseUnit, courseUnits, unitName, UNITS, UNIT_ORDER, tierLabel, TIERS} from '../catalog.js';
import {listedTopics} from '../topics.js';
import {toneOf} from '../components/search.js';
import {topicStatus, dueNow, checkable} from '../components/progress.js';
import {href} from '../router.js';
import {rich} from '../tex.js';

const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const STATUS_FILTERS = [
  {id: 'all', label: 'All'},
  {id: 'todo', label: 'To do', test: st => st === 'new' || st === 'developing'},
  {id: 'gaps', label: 'Gaps', test: st => st === 'gap'},
  {id: 'secure', label: 'Secure', test: st => st === 'secure'},
  {id: 'mastered', label: 'Mastered', test: st => st === 'mastered'},
  {id: 'due', label: 'Due', due: true}
];

/** Video length text for a topic meta. */
export const videoLength = meta => (meta?.video ? fmtDur(meta.video.dur || meta.video.est || 0) : null);

/** A topic card (link). */
export function topicCard(meta, state, {due = false, courseId = null} = {}) {
  const rec = state.topics[meta.id];
  const st = topicStatus(state, meta.id);
  const p = rec?.p;
  const len = videoLength(meta);
  const tone = toneOf(courseId ? courseUnit(courseId, meta) : meta.unit);
  const stub = !!meta.stub;
  const badges = h('span', {class: 'tc-badges'},
    due ? h('span', {class: 'badge badge-due'}, icon('refresh', 12), 'Due') : null);
  return h('a', {class: `tcard tone-${tone}${stub ? ' is-stub' : ''}`, href: href('topic', {id: meta.id}), dataset: {topic: meta.id}},
    h('span', {class: 'tcard-top'},
      h('span', {class: 'chip chip-sm chip-tier'}, tierLabel(meta.tier)),
      badges),
    h('strong', {class: 'tcard-title'}, meta.title),
    h('span', {class: 'tcard-sum', html: rich(meta.summary)}),
    h('span', {class: 'tcard-foot'},
      stub ? h('span', {class: 'tcard-soon'}, icon('clock', 14), 'Coming soon')
        : h('span', {class: 'tcard-len'}, icon('film', 14), len ? h('span', {class: 'tnum'}, len) : 'No video yet'),
      stub ? null : h('span', {class: `tcard-mastery ${STATUS[st].tone}`},
        h('span', {class: 'meter meter-xs', 'aria-hidden': 'true'}, h('span', {class: 'meter-fill', style: `width:${Math.round((p ?? 0) * 100)}%`})),
        h('span', {class: 'tcard-st'}, rec ? STATUS[st].label : 'Not started'))));
}

export async function render(view, ctx) {
  const {store} = ctx;
  const s0 = store.get();
  const course = COURSES[s0.courseId];
  ctx.setTitle('Topics');
  const all = course ? courseTopics(course) : listedTopics();
  const unitOf = t => (course ? courseUnit(course, t) : t.unit);
  const units = course ? courseUnits(course) : UNIT_ORDER.filter(u => all.some(t => t.unit === u));
  const tiers = [...new Set(all.map(t => t.tier))].sort((a, b) => (TIERS[a]?.order ?? 0) - (TIERS[b]?.order ?? 0) || Object.keys(TIERS).indexOf(a) - Object.keys(TIERS).indexOf(b));
  const ready = all.filter(t => !t.stub).length;

  const state = {q: '', unit: ctx.params.unit && units.includes(ctx.params.unit) ? ctx.params.unit : '', tier: uiPrefs.get('topicsTier', ''), status: uiPrefs.get('topicsStatus', 'all')};
  if (!tiers.includes(state.tier)) state.tier = '';
  if (!STATUS_FILTERS.some(f => f.id === state.status)) state.status = 'all';

  const q = h('input', {type: 'search', class: 'input', placeholder: 'Search by topic or formula', 'aria-label': 'Search topics', autocomplete: 'off'});
  const unitSel = h('select', {class: 'input select', 'aria-label': 'Unit'},
    h('option', {value: ''}, 'All units'), units.map(u => h('option', {value: u}, unitName(course, u))));
  unitSel.value = state.unit;
  const tierRow = h('div', {class: 'chips', role: 'group', 'aria-label': 'Tier'});
  const statusRow = h('div', {class: 'chips', role: 'group', 'aria-label': 'Status'});
  // Only the short count line is a live region: re-announcing the whole grid on every keystroke is noise.
  const results = h('div', {class: 'tgroups'});
  const count = h('p', {class: 'muted small tnum', 'aria-live': 'polite'});

  // Chips are built once and updated in place, so the one being pressed keeps keyboard focus.
  const chip = (label, isOn, fn) => {
    const b = h('button', {type: 'button', class: 'fchip', 'aria-pressed': 'false', on: {click: fn}}, label);
    b.isOn = isOn;
    return b;
  };
  const tierChips = [chip('All tiers', () => !state.tier, () => { state.tier = ''; uiPrefs.set('topicsTier', ''); draw(); }),
    ...tiers.map(t => chip(tierLabel(t), () => state.tier === t, () => { state.tier = t; uiPrefs.set('topicsTier', t); draw(); }))];
  const statusChips = STATUS_FILTERS.map(f => chip(f.label, () => state.status === f.id, () => { state.status = f.id; uiPrefs.set('topicsStatus', f.id); draw(); }));
  tierRow.append(...tierChips);
  statusRow.append(...statusChips);

  function drawChips() {
    for (const b of [...tierChips, ...statusChips]) {
      const on = b.isOn();
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }

  function draw() {
    drawChips();
    const s = store.get();
    const due = new Set(dueNow(s).topics);
    const words = norm(state.q).split(' ').filter(Boolean);
    const f = STATUS_FILTERS.find(x => x.id === state.status);
    const shown = all.filter(t => {
      if (state.unit && unitOf(t) !== state.unit) return false;
      if (state.tier && t.tier !== state.tier) return false;
      if (f.test && (t.stub || !f.test(topicStatus(s, t.id)))) return false;
      if (f.due && !due.has(t.id)) return false;
      if (words.length) {
        const hay = norm(`${t.title} ${t.summary} ${(t.keyFacts || []).map(k => k.label).join(' ')}`);
        if (!words.every(w => hay.includes(w))) return false;
      }
      return true;
    });
    count.textContent = shown.length === all.length ? plural(all.length, 'topic') : `${shown.length} of ${plural(all.length, 'topic')}`;
    clear(results);
    if (!shown.length) {
      results.append(h('div', {class: 'empty-state'}, icon('search', 28), h('h2', null, 'No topics match'), h('p', {class: 'muted'}, 'Try a different word or clear the filters.'),
        h('button', {type: 'button', class: 'btn btn-secondary', on: {click: () => { reset(); q.focus(); }}}, 'Clear filters')));
      return;
    }
    for (const u of units) {
      const list = shown.filter(t => unitOf(t) === u);
      if (!list.length) continue;
      const tone = toneOf(u);
      const id = `u-${u}`;
      const canCheck = all.some(t => unitOf(t) === u && checkable(t));
      results.append(h('section', {class: 'tgroup', 'aria-labelledby': id},
        h('div', {class: 'tgroup-top'},
          h('h2', {class: 'tgroup-head', id}, h('span', {class: `swatch tone-${tone}`, 'aria-hidden': 'true'}), unitName(course, u), h('span', {class: 'muted small tnum'}, String(list.length))),
          canCheck ? h('a', {class: 'btn btn-ghost btn-sm tgroup-check', href: href('unit-check', {unit: u}), 'aria-label': `Check this unit: ${unitName(course, u)}`}, icon('clipboard', 16), h('span', null, 'Check this unit')) : null),
        h('div', {class: 'tgrid'}, list.map(t => topicCard(t, s, {due: due.has(t.id), courseId: course?.id})))));
    }
  }

  function reset() {
    state.q = ''; q.value = ''; state.unit = ''; unitSel.value = ''; state.tier = ''; state.status = 'all';
    uiPrefs.set('topicsTier', ''); uiPrefs.set('topicsStatus', 'all');
    syncHash();
    draw();
  }
  function syncHash() {
    const want = href('topics', {unit: state.unit || null});
    if (location.hash !== want) history.replaceState(history.state, '', location.pathname + location.search + want);
  }
  q.addEventListener('input', () => { state.q = q.value; draw(); });
  unitSel.addEventListener('change', () => { state.unit = unitSel.value; syncHash(); draw(); });

  view.append(
    h('header', {class: 'page-head'},
      h('div', null,
        h('h1', null, 'Topics'),
        h('p', {class: 'lead'}, course ? `Everything on ${course.exams.join(' + ')} · ${course.tier}. ${ready === all.length ? `${plural(all.length, 'topic')}, each with a video, notes and practice.` : ready ? `${ready} of ${all.length} topics have the new videos and practice so far.` : 'Topics are being rebuilt with videos and new practice — they appear here as they are ready.'}` : 'Every topic on MathQuest. Choose a course to see just yours.')),
      course ? null : h('button', {type: 'button', class: 'btn btn-primary', on: {click: () => ctx.openCourse()}}, 'Choose a course')),
    course?.code === '0580' ? h('p', null, h('a', {
      href: `../mathematics.html?tier=${course.track === 'nurture' ? 'core' : 'extended'}#past-paper-frequency`,
      class: 'btn'
    }, 'Past-paper frequency')) : null,
    h('div', {class: 'filters card'},
      h('div', {class: 'filters-row'}, h('div', {class: 'input-icon'}, icon('search', 18), q), unitSel),
      tiers.length > 1 ? h('div', {class: 'filters-row'}, h('span', {class: 'filters-label'}, 'Tier'), tierRow) : null,
      h('div', {class: 'filters-row'}, h('span', {class: 'filters-label'}, 'Status'), statusRow, count)),
    results);
  draw();
  const unsub = store.subscribe(() => draw());
  ctx.onCleanup(unsub);

  return {
    update(route) {
      const u = route.params.unit && units.includes(route.params.unit) ? route.params.unit : '';
      state.unit = u; unitSel.value = u;
      draw();
      return true;
    }
  };
}
