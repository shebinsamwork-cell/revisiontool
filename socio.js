const TABLES = {
  thinkers: ['name', 'ideas', 'books', 'criticism', 'example'],
  pyq: ['year', 'paper', 'marks', 'topic', 'question'],
  examples: ['topic', 'example', 'source'],
  links: ['theory', 'india', 'note'],
  compare: ['topic', 'a', 'a_view', 'b', 'b_view']
};

const SYLLABUS = {
  'Paper 1': ['Sociology: the discipline', 'Sociology as science', 'Research methods and analysis', 'Sociological thinkers', 'Stratification and mobility', 'Works and economic life', 'Politics and society', 'Religion and society', 'Systems of kinship', 'Social change in modern society'],
  'Paper 2: Introducing Indian society': ['Perspectives on Indian society', 'Impact of colonial rule'],
  'Paper 2: Social structure': ['Rural and agrarian social structure', 'Caste system', 'Tribal communities', 'Social classes', 'Systems of kinship in India', 'Religion and society in India'],
  'Paper 2: Social change': ['Visions of social change', 'Rural and agrarian transformation', 'Industrialisation and urbanisation', 'Politics and society in India', 'Social movements', 'Population dynamics', 'Challenges of social transformation']
};

const table = async name => await read(`table-${name}.json`) || [];
const para = text => h('p', { textContent: text });
const box = (title, ...lines) => h('div', { className: 'deck' }, h('strong', { textContent: title }), ...lines.filter(Boolean).map(para));
const empty = name => para(`Nothing here yet. Upload ${name}.csv with columns ${TABLES[name].join(', ')}.`);
const pick = a => a[Math.floor(Math.random() * a.length)];
const record = (key, value) => { const all = load('progress', {}); (all[key] ||= []).push(value); save('progress', all); };

// Called by upload() for the five reference files
async function saveTable(name, text) {
  const [head = [], ...rows] = parseRows(text.replace(/^\uFEFF/, ''), ',');
  const keys = head.map(k => k.trim().toLowerCase());
  if (!TABLES[name].every(k => keys.includes(k)) || !rows.length) throw new Error(`${name}.csv needs columns: ${TABLES[name].join(', ')}`);
  if ((await table(name)).length && !confirm(`Replace your existing ${name} list?`)) return say('');
  const data = rows.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()])));
  await write(`table-${name}.json`, data);
  if (name === 'thinkers') {
    const cards = data.flatMap(t => [['ideas', 'key ideas'], ['criticism', 'criticisms'], ['example', 'Indian example']]
      .filter(([k]) => t[k]).map(([k, label]) => {
        const front = `${t.name}: ${label}?`;
        return { id: hash(front), front, back: t[k], tags: ['P1-thinkers'] };
      }));
    const index = await read('decks.json') || [];
    await write('thinkers.json', cards);
    await write('decks.json', [...index.filter(d => d.file !== 'thinkers.json'), { name: 'thinkers', file: 'thinkers.json', count: cards.length }]);
  }
  say(`Saved ${data.length} rows.`);
}

// ---------- Tools ----------
async function thinkers() {
  const list = await table('thinkers');
  show(...(list.length ? list.map(t => h('details', {}, h('summary', { textContent: t.name }),
    box(t.name, `Ideas: ${t.ideas}`, `Books: ${t.books}`, `Criticism: ${t.criticism}`, `Indian example: ${t.example}`))) : [empty('thinkers')]));
}

async function links() {
  const list = await table('links');
  show(...(list.length ? list.map(l => box(`${l.theory} and ${l.india}`, l.note)) : [empty('links')]));
}

async function compare() {
  const list = await table('compare');
  show(...(list.length ? list.map(c => box(c.topic, `${c.a}: ${c.a_view}`, `${c.b}: ${c.b_view}`)) : [empty('compare')]));
}

async function pyq() {
  const list = await table('pyq');
  if (!list.length) return show(empty('pyq'));
  const out = h('div');
  const choose = key => {
    const s = h('select', {}, ...['', ...new Set(list.map(q => q[key]))].map(v => h('option', { value: v, textContent: v || `All ${key}s` })));
    s.onchange = draw;
    return s;
  };
  const year = choose('year'), topic = choose('topic');
  function draw() {
    out.replaceChildren(...list.filter(q => (!year.value || q.year === year.value) && (!topic.value || q.topic === topic.value))
      .map(q => box(q.question, `${q.year} ${q.paper}, ${q.marks} marks, ${q.topic}`)));
  }
  show(year, topic, out);
  draw();
}

async function examples() {
  const list = await table('examples');
  const inputs = TABLES.examples.map(k => h('input', { placeholder: k }));
  const add = btn('Save example', () => run(async () => {
    const entry = Object.fromEntries(TABLES.examples.map((k, i) => [k, inputs[i].value.trim()]));
    if (!entry.topic || !entry.example) return say('Add a topic and an example.');
    if (!config().token) return say('Add your token in Settings first.');
    add.disabled = true;
    try { await write('table-examples.json', [...await table('examples'), entry]); }
    finally { add.disabled = false; }
    await examples();
    say('Example saved.');
  }));
  show(...inputs, add, ...list.map(e => box(e.topic, e.example, e.source)));
}

async function answer() {
  const own = await table('pyq');
  const list = own.length ? own : [
    { marks: '10', question: 'Distinguish between sociology and common sense.' },
    { marks: '15', question: 'Examine Weber’s idea of the Protestant ethic.' },
    { marks: '20', question: 'Is caste in India weakening or changing its form? Discuss.' }
  ];
  const q = pick(list);
  const marks = Number(q.marks) || 10;
  const end = Date.now() + Math.round(marks * 0.72) * 6e4;
  const clock = h('p', { className: 'clock' });
  const tick = () => {
    const s = Math.max(0, Math.round((end - Date.now()) / 1000));
    clock.textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'Time is up';
  };
  const checks = ['Definition or context', 'Thinkers', 'Critique', 'Example', 'Conclusion']
    .map(t => h('label', { className: 'check' }, h('input', { type: 'checkbox' }), t));
  const done = btn('Finish answer', () => {
    clearInterval(timer);
    const score = checks.filter(c => c.firstChild.checked).length;
    record('_answers', { date: dayKey(), score });
    done.disabled = true;
    say(`Saved. You covered ${score} of 5.`);
  });
  show(box(q.question, `${marks} marks. Write on paper, then tick what you covered.`), clock, ...checks,
    h('div', { className: 'row' }, done, btn('Another question', () => run(answer), 'quiet')));
  tick();
  const timer = setInterval(() => clock.isConnected ? tick() : clearInterval(timer), 500);
}

async function blurt() {
  const topics = {};
  (await table('thinkers')).forEach(t => topics[t.name] = [...t.ideas.split(';'), ...t.criticism.split(';')]);
  for (const d of await read('decks.json') || []) {
    if (d.file === 'thinkers.json') continue;
    (await read(d.file) || []).forEach(c => c.tags.forEach(tag => (topics[tag] ||= []).push(`${c.front} ${c.back}`)));
  }
  const names = Object.keys(topics);
  if (!names.length) return show(para('Upload thinkers.csv or a tagged deck first.'));
  const select = h('select', {}, ...names.map(n => h('option', { textContent: n })));
  const text = h('textarea', { rows: 10, placeholder: 'Write everything you remember' });
  const reveal = btn('Show key points', () => {
    reveal.disabled = select.disabled = true;
    const points = topics[select.value].map(p => p.trim()).filter(Boolean);
    const checks = points.map(p => h('label', { className: 'check' }, h('input', { type: 'checkbox' }), p));
    const done = btn('Save result', () => {
      const got = checks.filter(c => c.firstChild.checked).length;
      record('_blurt', { date: dayKey(), topic: select.value, got, of: points.length });
      done.disabled = true;
      say(`You recalled ${got} of ${points.length}.`);
    });
    $('view').append(para('Tick what you wrote.'), ...checks, done);
  });
  show(select, text, reveal);
}

function syllabus() {
  const all = load('progress', {});
  const marks = all._syllabus ||= {};
  const parts = Object.entries(SYLLABUS).flatMap(([part, topics]) => [h('h2', { textContent: part }), ...topics.map(topic => {
    const key = `${part}|${topic}`;
    const note = h('small', { textContent: marks[key] ? `Updated ${marks[key].date}` : '' });
    const s = h('select', {}, ...['Not started', 'Studied', 'Revised'].map(v => h('option', { textContent: v })));
    s.value = marks[key]?.status || 'Not started';
    s.onchange = () => {
      marks[key] = { status: s.value, date: dayKey() };
      note.textContent = `Updated ${dayKey()}`;
      save('progress', all);
    };
    return h('label', {}, topic, s, note);
  })]);
  show(...parts);
}

// ---------- Landing page ----------
function home() {
  const marks = Object.values(load('progress', {})._syllabus || {});
  const total = Object.values(SYLLABUS).flat().length;
  const menu = [
    ['Flashcards and quiz', decks], ['Syllabus tracker', syllabus], ['Blurt mode', blurt], ['Answer timer', answer],
    ['Thinker bank', thinkers], ['Theory to India', links], ['Compare', compare], ['Past questions', pyq],
    ['Examples and data', examples], ['Stats', stats]
  ];
  show(greeting(),
    para(`Syllabus: ${marks.filter(m => m.status !== 'Not started').length} of ${total} topics covered.`),
    h('div', { className: 'tiles' }, ...menu.map(([label, fn]) => btn(label, () => {
      for (const key in screens) $(`nav-${key}`).removeAttribute('aria-current');
      run(fn);
    }, 'menu'))));
}

screens.home = home;
$('nav-home').onclick = () => open_('home');
open_('home');
