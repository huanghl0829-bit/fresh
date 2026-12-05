const components = {
  core: ['1', '3'],
  extended: ['2', '4'],
};

export function reviewedPapers(papers, tier, period, component) {
  return papers.filter(paper => components[tier].includes(paper.variant[0])
    && (period === 'current' ? paper.year >= 2025 : paper.year < 2025)
    && (!component || paper.variant[0] === component));
}

export function countSkills(papers) {
  const bySkill = new Map();
  for (const paper of papers) {
    for (const [question, tags] of Object.entries(paper.questions)) {
      for (const skill of new Set(tags)) {
        if (!bySkill.has(skill)) bySkill.set(skill, new Map());
        const byPaper = bySkill.get(skill);
        if (!byPaper.has(paper)) byPaper.set(paper, []);
        byPaper.get(paper).push(question);
      }
    }
  }
  return bySkill;
}

const sessionNames = {mar: 'Feb/Mar', jun: 'May/Jun', nov: 'Oct/Nov'};
const paperLabel = paper => `${sessionNames[paper.session]} ${paper.year} · 0580/${paper.variant}`;
const countLabel = (count, name) => `${count} ${name}${count === 1 ? '' : 's'}`;

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function link(label, url) {
  const anchor = element('a', label);
  anchor.href = url;
  return anchor;
}

function paperLink(paper, type) {
  const url = `https://files.askzbot.com/papers/cie/0580/${paper.year}-${paper.session}/${type}-${paper.variant}.pdf`;
  return link(type === 'qp' ? paperLabel(paper) : 'Mark scheme', url);
}

function resultRow(skill, matches, total, tier, lessonBase) {
  const [code, name, lesson] = skill;
  const outsideCore = tier === 'core' && code.startsWith('E');
  const result = element('div', '', 'frequency-skill');
  const title = element('strong', name);
  title.title = `Cambridge syllabus reference ${code.split('-')[0]}`;
  const count = matches?.size ?? 0;
  const parts = matches ? Array.from(matches.values()).reduce((sum, list) => sum + list.length, 0) : 0;
  let label = 'Outside the current Core syllabus';
  if (!outsideCore || count) {
    label = total
      ? `${count} of ${countLabel(total, 'paper')} (${Math.round(100 * count / total)}%) · ${countLabel(parts, 'question part')}`
      : 'No reviewed papers';
    if (outsideCore) label += ' · Outside the current Core syllabus';
  }
  const summary = element('span', '', 'frequency-skill-line');
  summary.append(title, element('span', label, 'frequency-count'));
  if (count) {
    const details = element('details');
    const heading = element('summary');
    heading.append(summary);
    const refs = element('ul');
    for (const [paper, questions] of matches) {
      const item = element('li');
      item.append(paperLink(paper, 'qp'), ` · Q${questions.join(', Q')}`);
      refs.append(item);
    }
    details.append(heading, refs);
    result.append(details);
  } else {
    result.append(summary);
  }
  if ((!outsideCore || count) && lesson) {
    const lessonLink = link('Open lesson', lessonBase + lesson);
    lessonLink.setAttribute('aria-label', `Open lesson: ${name}`);
    result.append(lessonLink);
  }
  return result;
}

function mount(panel, data) {
  const filters = panel.querySelector('.frequency-filters');
  const tier = filters.querySelector('[name="tier"]');
  const period = filters.querySelector('[name="period"]');
  const component = filters.querySelector('[name="component"]');
  const search = filters.querySelector('[name="skill"]');
  const status = panel.querySelector('.frequency-status');
  const coverage = panel.querySelector('.frequency-coverage');
  const coverageList = coverage.querySelector('ul');
  const results = panel.querySelector('.frequency-results');
  const lessonBase = panel.dataset.lessonBase || 'mathquest/#/topic/';
  const requestedTier = new URLSearchParams(location.search).get('tier');
  if (requestedTier === 'core') tier.value = requestedTier;

  function setComponents() {
    const previous = component.value;
    component.replaceChildren(new Option('All papers', ''));
    for (const paper of components[tier.value]) {
      const format = period.value === 'current' ? (paper < '3' ? ' · Non-calculator' : ' · Calculator') : '';
      component.append(new Option(`Paper ${paper}${format}`, paper));
    }
    if (components[tier.value].includes(previous)) component.value = previous;
  }

  function render() {
    const papers = reviewedPapers(data.papers, tier.value, period.value, component.value);
    const stats = countSkills(papers);
    const query = search.value.trim().toLowerCase().split(/\s+/);
    let found = 0;
    const groups = document.createDocumentFragment();
    for (const [name, skills] of Object.entries(data.topics)) {
      const filtered = skills.filter(([code, label]) => query.every(word =>
        `${name} ${label} ${code}`.toLowerCase().includes(word)));
      if (!filtered.length) continue;
      found += filtered.length;
      const rank = ([code]) => stats.get(code)?.size ?? (tier.value === 'core' && code.startsWith('E') ? -1 : 0);
      const ranked = filtered.sort((a, b) => rank(b) - rank(a));
      const group = element('section', '', 'frequency-topic');
      group.append(element('h3', name), ...ranked.map(skill =>
        resultRow(skill, stats.get(skill[0]), papers.length, tier.value, lessonBase)));
      groups.append(group);
    }
    results.replaceChildren(groups);
    coverageList.replaceChildren(...papers.map(paper => {
      const item = element('li');
      item.append(paperLink(paper, 'qp'), ' · ', paperLink(paper, 'ms'));
      return item;
    }));
    const years = [...new Set(papers.map(paper => paper.year))].sort((a, b) => a - b);
    const sample = papers.length
      ? `${countLabel(papers.length, 'reviewed paper')} · Years covered: ${years.join(', ')}.`
      : 'No reviewed papers match these filters.';
    status.textContent = `${sample} ${found ? countLabel(found, 'skill') + '.' : 'No skills match your search.'}`;
  }

  for (const select of [tier, period]) select.addEventListener('change', () => {
    setComponents();
    render();
  });
  component.addEventListener('change', render);
  search.addEventListener('input', render);
  setComponents();
  render();
  filters.hidden = coverage.hidden = false;
}

const panel = typeof document === 'undefined' ? null : document.getElementById('past-paper-frequency');
if (panel) {
  panel.querySelector('.frequency-status').textContent = 'Loading reviewed papers…';
  fetch(new URL('./reviewed-papers.json', import.meta.url))
    .then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(data => mount(panel, data))
    .catch(() => {
      panel.querySelector('.frequency-status').textContent = 'The reviewed-paper data could not load. Reload the page to try again.';
    });
}
