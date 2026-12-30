const $ = id => document.getElementById(id);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const say = t => { $('msg').textContent = t; };

function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids);
  return el;
}
const btn = (label, onclick, className = '') => h('button', { textContent: label, onclick, className });
const show = (...els) => { say(''); $('view').replaceChildren(...els); };
const run = fn => Promise.resolve().then(fn).catch(e => say(e.message));

function config() {
  const onPages = location.hostname.endsWith('.github.io');
  const owner = onPages ? location.hostname.split('.')[0] : '';
  const repo = onPages ? location.pathname.split('/')[1] || location.hostname : '';
  return { owner, repo, branch: 'main', token: '', ...load('config', {}) };
}

// ---------- GitHub ----------
function api(file, options = {}, accept = 'application/vnd.github+json') {
  const c = config();
  const ref = options.method ? '' : `?ref=${encodeURIComponent(c.branch)}`;
  return fetch(`https://api.github.com/repos/${c.owner}/${c.repo}/contents/${encodeURIComponent(file)}${ref}`, {
    ...options, cache: 'no-store',
    headers: { Authorization: `Bearer ${c.token}`, Accept: accept }
  });
}

async function read(file) {
  const res = config().token
    ? await api(file, {}, 'application/vnd.github.raw+json')
    : await fetch(encodeURIComponent(file), { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Couldn't load ${file} (error ${res.status}). Check Settings.`);
  return res.json();
}

async function write(file, data) {
  const old = await api(file);
  if (!old.ok && old.status !== 404) throw new Error(`GitHub refused (error ${old.status}). Check Settings.`);
  const sha = old.ok ? (await old.json()).sha : undefined;
  const bytes = new TextEncoder().encode(JSON.stringify(data, null, 1));
  let binary = '';
  bytes.forEach(b => binary += String.fromCharCode(b));
  const res = await api(file, { method: 'PUT', body: JSON.stringify({
    message: `Update ${file}`, content: btoa(binary), sha, branch: config().branch
  }) });
  if (!res.ok) throw new Error(`Couldn't save ${file} (error ${res.status}). Check the token has Contents write access.`);
}

// ---------- Import ----------
function parseRows(text, sep) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  row.push(cell); rows.push(row);
  return rows.filter(r => r.some(c => c.trim()));
}

const hash = s => [...s].reduce((n, c) => (Math.imul(n, 31) + c.codePointAt(0)) >>> 0, 7).toString(36);
const plain = s => new DOMParser()
  .parseFromString(s.replace(/<br\s*\/?>|<\/(div|p|li)>/gi, '\n'), 'text/html')
  .body.textContent.trim();

function toCards(raw) {
  const lines = raw.replace(/^\uFEFF/, '').split('\n');
  const meta = {};
  while (lines[0]?.startsWith('#')) {
    const [key, value] = lines.shift().slice(1).trim().split(':');
    meta[key] = value;
  }
  const text = lines.join('\n');
  const sep = meta.separator?.toLowerCase() === 'tab' || lines[0]?.includes('\t') ? '\t'
    : meta.separator?.toLowerCase() === 'semicolon' ? ';' : ',';
  let rows = parseRows(text, sep);
  const head = (rows[0] || []).map(c => c.trim().toLowerCase());
  let col;
  if (head.includes('front') && head.includes('back')) {
    rows = rows.slice(1);
    col = { id: head.indexOf('id'), front: head.indexOf('front'), back: head.indexOf('back'), tags: head.indexOf('tags') };
  } else {
    // Anki export: skip its guid, note type and deck columns
    const skip = ['guid column', 'notetype column', 'deck column'].map(k => meta[k] - 1);
    const tags = meta['tags column'] - 1;
    const fields = [...Array(rows[0]?.length || 0).keys()].filter(i => !skip.includes(i) && i !== tags);
    col = { id: meta['guid column'] - 1, front: fields[0], back: fields[1], tags: Number.isNaN(tags) ? fields[2] : tags };
  }
  return rows.map(r => {
    const front = plain(r[col.front] || ''), back = plain(r[col.back] || '');
    return { id: r[col.id] || hash(front), front, back, tags: (r[col.tags] || '').split(' ').filter(Boolean) };
  }).filter(c => c.front && c.back);
}

async function upload(file) {
  if (!config().token || !config().owner || !config().repo) throw new Error('Add your repo and token in Settings first.');
  say('Uploading…');
  const name = file.name.replace(/\.(csv|tsv|txt)$/i, '');
  const slug = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'deck';
  const path = `${slug === 'decks' ? 'decks-cards' : slug}.json`;
  if (TABLES[slug]) return saveTable(slug, await file.text());
  const cards = toCards(await file.text());
  if (!cards.length) throw new Error('No cards found. Each row needs a front and a back.');
  const index = await read('decks.json') || [];
  if (index.some(d => d.file === path) && !confirm(`Replace the existing "${name}" deck?`)) return say('');
  await write(path, cards);
  await write('decks.json', [...index.filter(d => d.file !== path), { name, file: path, count: cards.length }]);
  say(`Uploaded ${cards.length} cards. Other visitors see them in a minute or two.`);
}

// ---------- Analytics ----------
// The daily log lives inside progress, so export and import include it.
const dayKey = (ago = 0) => { const d = new Date(); d.setDate(d.getDate() - ago); return d.toLocaleDateString('en-CA'); };
const today = all => (all._log ||= {})[dayKey()] ||= { reviews: 0, again: 0, right: 0, asked: 0 };

function streak(log) {
  let ago = log[dayKey()]?.reviews ? 0 : 1, n = 0;
  while (log[dayKey(ago++)]?.reviews) n++;
  return n;
}

function greeting() {
  const hour = new Date().getHours();
  const log = load('progress', {})._log || {};
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const exam = load('exam', '');
  const left = Math.ceil((new Date(`${exam}T00:00`) - Date.now()) / 864e5);
  const parts = [`${part}, Shebin.`, `Streak: ${streak(log)} day(s).`];
  if (exam && left >= 0) parts.push(`${left} day(s) to your exam.`);
  return h('p', { textContent: parts.join(' ') });
}

async function stats() {
  const all = load('progress', {}), log = all._log || {};
  const days = Object.values(log);
  const sum = key => days.reduce((n, d) => n + d[key], 0);
  const percent = (a, b) => b ? `${Math.round(100 * a / b)}%` : 'none yet';
  const tile = (label, value) => h('div', { className: 'tile' }, h('b', { textContent: value }), label);

  const last = [...Array(14).keys()].reverse().map(ago => ({ date: dayKey(ago), n: log[dayKey(ago)]?.reviews || 0 }));
  const max = Math.max(1, ...last.map(d => d.n));
  const chart = h('div', { className: 'chart' }, ...last.map(d => {
    const bar = h('i', { title: `${d.date}: ${d.n} reviews` });
    bar.style.height = `${70 * d.n / max}%`;
    return h('div', {}, h('small', { textContent: d.n || '' }), bar, h('small', { textContent: Number(d.date.slice(8)) }));
  }));

  const index = await read('decks.json') || [];
  const weak = [], tags = {};
  const perDeck = await Promise.all(index.map(async d => {
    const cards = await read(d.file) || [];
    const state = all[d.file] || {};
    const seen = cards.filter(c => state[c.id]);
    seen.forEach(c => { if (state[c.id].ease < 2.5) weak.push({ front: c.front, ease: state[c.id].ease }); });
    seen.forEach(c => c.tags.forEach(t => { const x = tags[t] ||= { ease: 0, n: 0 }; x.ease += state[c.id].ease; x.n++; }));
    const mastered = seen.filter(c => state[c.id].days >= 21).length;
    return h('li', { textContent: `${d.name}: ${seen.length} of ${cards.length} studied, ${mastered} mastered` });
  }));
  weak.sort((a, b) => a.ease - b.ease);

  const exam = h('input', { type: 'date', value: load('exam', '') });
  exam.onchange = () => { save('exam', exam.value); say('Exam date saved.'); };

  show(
    h('div', { className: 'tiles' },
      tile('reviews today', log[dayKey()]?.reviews || 0),
      tile('day streak', streak(log)),
      tile('cards recalled', percent(sum('reviews') - sum('again'), sum('reviews'))),
      tile('quiz score', percent(sum('right'), sum('asked')))),
    h('h2', { textContent: 'Last 14 days' }), chart,
    h('h2', { textContent: 'Your decks' }), h('ul', {}, ...perDeck),
    h('h2', { textContent: 'Cards to work on' }),
    weak.length ? h('ul', {}, ...weak.slice(0, 5).map(w => h('li', { textContent: w.front })))
      : h('p', { textContent: 'No weak cards yet.' }),
    h('h2', { textContent: 'Topics, weakest first' }),
    h('ul', {}, ...Object.entries(tags).sort((a, b) => a[1].ease / a[1].n - b[1].ease / b[1].n)
      .map(([t, x]) => h('li', { textContent: `${t}: ${x.n} studied` }))),
    para(`Timed answers: ${all._answers?.length || 0}. Blurt sessions: ${all._blurt?.length || 0}.`),
    h('label', {}, 'Exam date', exam));
}

// ---------- Screens ----------
async function decks() {
  const index = await read('decks.json') || [];
  const progress = load('progress', {});
  const rows = await Promise.all(index.map(async d => {
    const cards = await read(d.file);
    if (!cards) return '';
    const state = progress[d.file] || {};
    const due = cards.filter(c => !(state[c.id]?.due > Date.now()));
    return h('div', { className: 'deck' },
      h('strong', { textContent: d.name }),
      h('div', { textContent: `${due.length} due of ${cards.length}` }),
      h('progress', { max: cards.length || 1, value: cards.length - due.length, ariaLabel: 'Cards not due' }),
      h('div', { className: 'row' },
        btn('Study', () => study(d, due)),
        btn('Quiz', () => quiz(d, cards), 'quiet')));
  }));
  show(greeting(), ...(rows.length ? rows : [h('p', { textContent: 'No decks yet. Add your token in Settings, then upload a CSV.' })]));
}

function study(deck, queue) {
  const card = queue[0];
  if (!card) return show(h('p', { textContent: 'Nothing due in this deck. Come back later.' }));
  const face = h('div', { className: 'card', textContent: card.front });
  const row = h('div', { className: 'row' });
  row.append(btn('Show answer', () => {
    face.append(h('hr'), card.back);
    face.classList.add('flip');
    row.replaceChildren(...['Again', 'Hard', 'Good', 'Easy'].map((label, grade) =>
      btn(label, () => { rate(deck.file, card.id, grade); queue.shift(); if (grade === 0) queue.push(card); study(deck, queue); }, label.toLowerCase())));
  }));
  show(h('p', { textContent: `${deck.name}: ${queue.length} left` }), face, row);
}

// Simplified SM-2 spaced repetition
function rate(file, id, grade) {
  const all = load('progress', {});
  const s = (all[file] ||= {})[id] || { days: 0, ease: 2.5 };
  s.ease = Math.max(1.3, s.ease + [-0.2, -0.15, 0, 0.15][grade]);
  s.days = [0, Math.max(1, s.days * 1.2), Math.max(1, s.days * s.ease), Math.max(4, s.days * s.ease * 1.3)][grade];
  s.due = Date.now() + (s.days ? s.days * 864e5 : 6e5);
  all[file][id] = s;
  const day = today(all);
  day.reviews++;
  if (grade === 0) day.again++;
  save('progress', all);
}

const shuffle = a => a.map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(x => x[1]);

function quiz(deck, cards) {
  const answers = [...new Set(cards.map(c => c.back))];
  if (answers.length < 4) return say('A quiz needs at least 4 different answers.');
  const questions = shuffle(cards).slice(0, 10);
  let n = 0, score = 0;
  const next = () => {
    const card = questions[n];
    if (!card) {
      const all = load('progress', {}), day = today(all);
      day.right += score;
      day.asked += questions.length;
      save('progress', all);
      return show(h('p', { textContent: `Shebin, you scored ${score} out of ${questions.length}.` }), btn('Try again', () => quiz(deck, cards)));
    }
    const options = shuffle([card.back, ...shuffle(answers.filter(a => a !== card.back)).slice(0, 3)]);
    let done = false;
    const buttons = options.map(o => btn(o, () => {
      if (done) return;
      done = true;
      if (o === card.back) score++;
      buttons.forEach((b, i) => { if (options[i] === card.back) b.className = 'right'; else if (options[i] === o) b.className = 'wrong'; });
      say(o === card.back ? 'Correct.' : `Not quite. Answer: ${card.back}`);
      $('view').append(btn('Next question', () => { n++; next(); }));
    }, 'quiet'));
    show(h('div', { className: 'card', textContent: card.front }), ...buttons.map(b => h('div', { className: 'row' }, b)));
  };
  next();
}

function uploadScreen() {
  const input = h('input', { type: 'file', accept: '.csv' });
  input.onchange = () => run(async () => { await upload(input.files[0]); input.value = ''; });
  show(h('p', { textContent: 'Choose a CSV with columns id, front, back, tags. The file name becomes the deck name.' }), input);
}

function settings() {
  const c = config();
  const inputs = {};
  const fields = [['owner', 'GitHub username'], ['repo', 'Repository name'], ['branch', 'Branch'], ['token', 'Access token']]
    .map(([key, label]) => h('label', {}, label,
      inputs[key] = h('input', { value: c[key], type: key === 'token' ? 'password' : 'text', autocapitalize: 'off' })));
  const restore = h('input', { type: 'file', accept: '.json' });
  restore.onchange = () => run(async () => {
    save('progress', { ...load('progress', {}), ...JSON.parse(await restore.files[0].text()) });
    say('Progress imported.');
  });
  show(...fields,
    h('div', { className: 'row' },
      btn('Save settings', () => {
        save('config', Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])));
        say('Settings saved.');
      }),
      btn('Export progress', () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(load('progress', {}))]));
        h('a', { href: url, download: 'progress.json' }).click();
      }, 'quiet')),
    h('label', {}, 'Import progress', restore));
}

const screens = { decks: () => run(decks), stats: () => run(stats), upload: uploadScreen, settings };
function open_(name) {
  for (const key in screens) $(`nav-${key}`).toggleAttribute('aria-current', key === name);
  screens[name]();
}
for (const key in screens) $(`nav-${key}`).onclick = () => open_(key);




