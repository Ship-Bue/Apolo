'use strict';
const KEY = 'organizador-v1';
const CATS = ['Alimentação', 'Mercado', 'Transporte', 'Moradia', 'Contas', 'Saúde', 'Lazer', 'Compras', 'Outros'];
const IGNORE = 'Ignorar'; // só para filtros: o lançamento vem desmarcado no extrato
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }); // um só, porque criar é lento
const money = c => BRL.format(c / 100);
const cap = s => s[0].toUpperCase() + s.slice(1);

// Datas são sempre 'AAAA-MM-DD' no horário local, nunca UTC.
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const addMonth = (m, n) => { const d = parse(m + '-01'); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };
const longDate = s => cap(parse(s).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
const shortDate = s => parse(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const monthName = m => cap(parse(m + '-01').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }));

// "1.234,56", "1234.56" e "1.234" viram centavos; devolve null se for inválido.
function cents(text) {
  let s = String(text).replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return /^\d{1,9}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null;
}

// O nome é guardado mesmo se este aparelho ainda não conhece a categoria.
const catName = v => typeof v === 'string' ? v.trim().slice(0, 40) : '';
const amountText = c => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const weekDays = v => Array.isArray(v) ? [0, 1, 2, 3, 4, 5, 6].filter(i => v.includes(i)) : [];
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && iso(parse(v)) === v;
const empty = () => ({ version: 1, tasks: [], expenses: [], workouts: [], sessions: [], rules: [], cats: [], events: [], budget: 0 });

const HM = /^([01]\d|2[0-3]):[0-5]\d$/, REPEAT = { weekly: 'toda semana', monthly: 'todo mês', yearly: 'todo ano' };
function cleanEvent(x) {
  if (!x || !/^e-\w+$/.test(x.id) || typeof x.title !== 'string' || !x.title.trim() || !isDate(x.date)) return null;
  const time = HM.test(x.time) ? x.time : '';
  return { id: x.id, title: x.title.trim().slice(0, 200), date: x.date, time, to: time && HM.test(x.to) && x.to > time ? x.to : '',
    place: typeof x.place === 'string' ? x.place.trim().slice(0, 200) : '', repeat: Object.hasOwn(REPEAT, x.repeat) ? x.repeat : 'none' };
}

// Aceita só o formato conhecido; lança erro se o arquivo não servir.
function clean(raw) {
  // Conserta anos digitados com 2 dígitos (0026 vira 2026).
  const year = o => o && typeof o.date === 'string' && /^00\d\d-/.test(o.date) ? { ...o, date: '20' + o.date.slice(2) } : o;
  const need = (ok) => { if (!ok) throw new Error('formato inválido'); };
  const amount = v => Number.isSafeInteger(v) && v >= 0;
  need(raw && raw.version === 1);
  for (const k of ['tasks', 'expenses', 'workouts', 'sessions']) need(Array.isArray(raw[k]));
  return {
    version: 1,
    budget: amount(raw.budget) ? raw.budget : 0,
    // Filtros de categoria. Opcional: dados antigos não têm; um filtro estragado é só descartado.
    rules: [...new Map((Array.isArray(raw.rules) ? raw.rules : []).filter(x => x && /^r-\w+$/.test(x.id) && typeof x.match === 'string' && x.match.trim() && catName(x.cat))
      .map(x => [x.id, { id: x.id, match: x.match, cat: x.cat, name: typeof x.name === 'string' ? x.name : '' }])).values()],
    // Categorias criadas pela pessoa, também opcionais.
    cats: [...new Map((Array.isArray(raw.cats) ? raw.cats : []).filter(x => x && /^c-\w+$/.test(x.id) && catName(x.name)).map(x => [x.id, { id: x.id, name: catName(x.name) }])).values()],
    // Compromissos do calendário, também opcionais.
    events: [...new Map((Array.isArray(raw.events) ? raw.events : []).map(cleanEvent).filter(Boolean).map(x => [x.id, x])).values()],
    tasks: raw.tasks.map(year).map(t => {
      need(t.id && t.title && isDate(t.date));
      return { id: String(t.id), title: String(t.title), date: t.date, time: String(t.time || ''),
        repeat: ['daily', 'weekly'].includes(t.repeat) ? t.repeat : 'none',
        until: isDate(t.until) ? t.until : '', done: (Array.isArray(t.done) ? t.done : []).filter(isDate),
        // Dias da semana escolhidos. Opcional: sem eles, vale o dia da semana da data.
        ...(t.repeat === 'weekly' && weekDays(t.days).length && { days: weekDays(t.days) }) };
    }),
    expenses: raw.expenses.map(year).map(e => {
      need(e.id && isDate(e.date) && amount(e.cents));
      return { id: String(e.id), date: e.date, cents: e.cents, desc: String(e.desc || ''), cat: catName(e.cat) || 'Outros' };
    }),
    workouts: raw.workouts.map(w => {
      need(w.id && w.name && Array.isArray(w.exercises));
      return { id: String(w.id), name: String(w.name), days: (Array.isArray(w.days) ? w.days : []).filter(d => Number.isInteger(d) && d >= 0 && d < 7),
        exercises: w.exercises.map(x => { need(x.id && x.name); return { id: String(x.id), name: String(x.name), sets: String(x.sets || ''), reps: String(x.reps || ''), load: String(x.load || '') }; }) };
    }),
    sessions: raw.sessions.map(year).map(s => {
      need(s.workoutId && isDate(s.date));
      return { workoutId: String(s.workoutId), date: s.date, name: String(s.name || 'Treino'), checked: (Array.isArray(s.checked) ? s.checked : []).map(String), finished: !!s.finished,
        // Carga usada em cada exercício. Opcional: treinos antigos não têm esse campo.
        ...(s.loads && typeof s.loads === 'object' && !Array.isArray(s.loads) && { loads: Object.fromEntries(Object.entries(s.loads).filter(([, v]) => v && typeof v === 'string')) }) };
    }),
  };
}

const newMeta = () => ({ uid: '', cursor: 0, shadow: {}, v: 5 });
// Um item estragado não pode travar o app: ele é separado, e o texto original fica guardado.
function salvage(raw, text) {
  try { return clean(raw); } catch {}
  const out = empty(); let lost = 0;
  if (raw?.version !== 1) throw new Error('formato inválido');
  Object.assign(out, clean({ ...empty(), budget: raw.budget, rules: raw.rules, cats: raw.cats, events: raw.events }));
  for (const k of ['tasks', 'expenses', 'workouts', 'sessions']) for (const x of raw[k]) {
    try { out[k].push(clean({ ...empty(), [k]: [x] })[k][0]); }
    catch { lost++; delete meta.shadow[k === 'sessions' ? `${k}|${x?.date}|${x?.workoutId}` : `${k}|${x?.id}`]; }
  }
  if (lost) { localStorage.setItem('organizador-recusados', text); setTimeout(() => toast(`${lost} item com dados inválidos foi separado`), 500); }
  return out;
}
let db = empty(), meta = newMeta(); // meta: o que já foi sincronizado; salvo junto com os dados
const readMeta = r => r.sync && typeof r.sync.uid === 'string' && Number.isSafeInteger(r.sync.cursor) && r.sync.shadow ? (r.sync.v === 5 ? r.sync : { ...r.sync, cursor: 0, v: 5 }) : newMeta(); // versões antigas perdiam filtros, categorias, dias da semana e compromissos: relê uma vez
let locked = false; // dados ilegíveis: não sobrescrever
try {
  const saved = localStorage.getItem(KEY);
  if (saved) { const raw = JSON.parse(saved); meta = readMeta(raw); db = salvage(raw, saved); }
} catch { locked = true; }

let allLate = false; // mostra todas as tarefas que ficaram para trás
let setup = false; // tela de filtros e categorias, dentro da aba Gastos
let tab = 'hoje', day = today(), month = day.slice(0, 7), lastToday = day;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('act'); t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3000);
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify({ ...db, sync: meta })); }
  catch { toast('Não foi possível salvar. Exporte um backup.'); }
}
function save() {
  if (locked) return toast('Dados ilegíveis: restaure um backup antes de continuar');
  persist(); render(); syncSoon();
}

const occurs = (t, d) => d >= t.date && (!t.until || d <= t.until) &&
  (t.repeat === 'daily' || (t.repeat === 'weekly' ? daysOf(t).includes(parse(d).getDay()) : t.date === d));
const daysOf = t => t.days || [parse(t.date).getDay()];
// "todo dia", "toda terça", "dias úteis" ou "seg, qua e sex".
function repeatText(t) {
  if (t.repeat === 'daily') return 'todo dia';
  if (t.repeat !== 'weekly') return '';
  const l = daysOf(t), n = l.map(i => WD[i].toLowerCase());
  if (l.length === 1) return `${l[0] % 6 ? 'toda' : 'todo'} ${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][l[0]]}`;
  if (l.join('') === '12345') return 'dias úteis';
  return `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}`;
}
// Quantas vezes seguidas a tarefa foi feita até o dia d. Hoje ainda não feita não quebra a sequência.
function streak(t, d) {
  if (t.repeat === 'none' || d > today()) return 0;
  const done = new Set(t.done); let n = 0;
  if (d === today() && !done.has(d)) d = addDays(d, -1);
  for (; d >= t.date; d = addDays(d, -1)) if (occurs(t, d)) { if (!done.has(d)) break; n++; }
  return n;
}
const streakText = (t, d) => { const n = streak(t, d); return n < 2 ? '' : t.repeat === 'daily' ? `${n} dias seguidos` : `${n} vezes seguidas`; };
const tasksOn = d => db.tasks.filter(t => occurs(t, d)).sort((a, b) =>
  t2(a, d) - t2(b, d) || (a.time || '99').localeCompare(b.time || '99'));
const t2 = (t, d) => t.done.includes(d) ? 1 : 0;
const spent = list => list.reduce((s, e) => s + e.cents, 0);
const sessionOf = (id, d) => db.sessions.find(s => s.workoutId === id && s.date === d);
// Tarefas únicas de dias anteriores que não foram concluídas, da mais recente para a mais antiga.
const lateTasks = () => db.tasks.filter(t => t.repeat === 'none' && t.date < today() && !t.done.includes(t.date)).sort((a, b) => b.date.localeCompare(a.date));
// "32,5 kg" vira { n: 32.5, unit: 'kg' }; texto livre, como "peso do corpo", devolve null.
function weight(text) {
  const m = /^(\d{1,4}(?:[.,]\d{1,2})?)\s*([a-zà-ú]*)$/i.exec(String(text ?? '').trim());
  return m && { n: Number(m[1].replace(',', '.')), unit: m[2] || 'kg' };
}
const decimal = n => String(Math.round(n * 100) / 100).replace('.', ',');
const loadLog = (id, x) => db.sessions.filter(s => s.workoutId === id && s.loads?.[x]).sort((a, b) => a.date.localeCompare(b.date)).map(s => ({ date: s.date, load: s.loads[x] }));
const showLoad = t => { const n = weight(t); return n ? `${decimal(n.n)} ${n.unit}` : t || ''; };
// Cargas escolhidas para um dia passado antes de marcar, ou desmarcadas há pouco.
const planned = new Map(), planKey = (w, x) => `${day}|${w.id}|${x.id}`;
const didIt = (s, x) => !!s && (s.checked.includes(x.id) || !!s.loads?.[x.id] || (s.finished && !s.checked.length));
function loadOn(w, x, s) {
  const known = s?.loads?.[x.id] || planned.get(planKey(w, x));
  if (known || day >= today()) return known || x.load;
  return didIt(s, x) ? '' : loadLog(w.id, x.id).filter(l => l.date < day).pop()?.load || x.load;
}
const exInfo = x => [x.sets && x.reps ? `${x.sets} × ${x.reps}` : x.sets ? `${x.sets} séries` : x.reps ? `${x.reps} reps` : '', x.load].filter(Boolean).join(', ');

const ICON = { prev: 'M15 4l-8 8 8 8', next: 'M9 4l8 8-8 8', gear: 'M3 7h10M19 7h2M3 17h2M11 17h10M16 4v6M8 14v6' };
const icon = (name, act, label, n = '') => `<button class="icon" data-act="${act}" data-n="${n}" aria-label="${label}"><svg viewBox="0 0 24 24"><path d="${ICON[name]}"/></svg></button>`;
// p: progresso mostrado na linha sob o título, de 0 a 1; null esconde a linha.
const hero = (word, p, label, act, sum = '', art = false) => `<header class="hero ${art ? 'art' : ''}"><div class="bar"><b>${esc(label)}</b>${act === 'day' && day !== today() ? '<button class="icon" data-act="goToday"><b>Hoje</b></button>' : ''}${icon('prev', act, 'Anterior', -1)}${icon('next', act, 'Próximo', 1)}${icon('gear', 'settings', 'Ajustes e backup')}</div>
  <h1 class="word">${esc(cap(String(word)))}</h1>${sum}${p === null ? '' : `<div class="rise" data-p="${p}"><i></i></div>`}</header>`;
const dayMonth = s => parse(s).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
const weekday = s => parse(s).toLocaleDateString('pt-BR', { weekday: 'long' }).split('-')[0];

function taskList(d) {
  const list = tasksOn(d);
  if (!list.length) return '<p class="empty">Nada marcado. Escreva uma tarefa acima.</p>';
  return `<div class="rows">${list.map(t => `<div class="row ${t2(t, d) ? 'done' : ''}">
    <input class="check" type="checkbox" data-act="done" data-id="${esc(t.id)}" aria-label="Concluir ${esc(t.title)}" ${t2(t, d) ? 'checked' : ''}>
    <button class="grow" data-act="task" data-id="${esc(t.id)}"><span class="what">${esc(t.title)}</span>${t.time || t.repeat !== 'none' ? `<small>${esc([t.time, repeatText(t), streakText(t, d)].filter(Boolean).join(', '))}</small>` : ''}</button></div>`).join('')}</div>`;
}
function expenseList(list) {
  return `<div class="rows">${list.map(e => `<button class="row" data-act="expense" data-id="${esc(e.id)}">
    <span class="grow">${esc(showDesc(e.desc) || e.cat)}${e.desc ? `<small>${esc(e.cat)}</small>` : ''}</span><span class="num">${money(e.cents)}</span></button>`).join('')}</div>`;
}
// Lançamentos do mês separados por dia, com o total de cada um. A lista já vem ordenada.
function expenseDays(list) {
  const days = new Map();
  for (const e of list) days.has(e.date) ? days.get(e.date).push(e) : days.set(e.date, [e]);
  const name = d => d === today() ? 'Hoje' : d === addDays(today(), -1) ? 'Ontem' : `${cap(weekday(d))}, ${parse(d).getDate()}`;
  return [...days].map(([d, l]) => `<h3 class="date"><span>${esc(name(d))}</span><span class="num">${money(spent(l))}</span></h3>${expenseList(l)}`).join('');
}
function lateList() {
  const list = lateTasks(), show = allLate ? list : list.slice(0, 3);
  if (!list.length) return '';
  return `<h2>Ficou para trás</h2><div class="rows">${show.map(t => `<div class="row">
    <input class="check" type="checkbox" data-act="lateDone" data-id="${esc(t.id)}" aria-label="Concluir hoje ${esc(t.title)}">
    <button class="grow" data-act="task" data-id="${esc(t.id)}"><span class="what">${esc(t.title)}</span><small>${esc(`${weekday(t.date)}, ${dayMonth(t.date)}`)}</small></button>
    <button class="go side" data-act="bring" data-id="${esc(t.id)}" aria-label="Fazer hoje ${esc(t.title)}">Fazer hoje</button></div>`).join('')}</div>` +
    (list.length > show.length ? `<button class="btn del full" data-act="allLate">Ver todas (${list.length})</button>` : list.length > 1 ? '<button class="btn sec full" data-act="bringAll">Trazer todas para hoje</button>' : '');
}
const quick = '<form class="quick" data-form="quick"><input name="title" maxlength="200" placeholder="Nova tarefa" aria-label="Nova tarefa" autocomplete="off" enterkeyhint="done" required><button class="btn" aria-label="Adicionar tarefa">+</button></form>';

const views = {
  hoje() {
    const list = tasksOn(day), ok = list.filter(t => t2(t, day)).length;
    const ws = db.workouts.filter(w => w.days.includes(parse(day).getDay()));
    const ex = db.expenses.filter(e => e.date === day), plans = agendaOn(day);
    return hero(weekday(day), list.length ? ok / list.length : null, dayMonth(day), 'day',
      `<p class="sum">${!list.length ? plans.length ? `${plans.length} ${plans.length > 1 ? 'compromissos' : 'compromisso'}` : 'Dia livre' : ok === list.length ? 'Tudo feito' : `${ok} de ${list.length} feitas`}</p>`, true) +
      quick + taskList(day) + (plans.length ? '<h2>Na agenda</h2>' + agendaRows(plans) : '') + (day === today() ? lateList() : '') +
      `<div class="alsoGap"></div><section class="also ${alsoOpen ? 'on' : hinted ? '' : 'hint'}"><button class="pull" data-act="also" aria-expanded="${alsoOpen}" aria-controls="also" aria-label="Também no dia: treino e gastos"><svg viewBox="0 0 24 24"><path d="M5 15l7-7 7 7"/></svg></button><div id="also" ${alsoOpen ? '' : 'inert'}><h2>Também no dia</h2><div class="rows">` +
      ws.map(w => `<button class="row" data-act="tab" data-id="treino"><span class="grow">${esc(w.name)}</span><span class="${sessionOf(w.id, day)?.finished ? 'mute' : 'go'}">${sessionOf(w.id, day)?.finished ? 'Treino feito' : 'Treinar'}</span></button>`).join('') +
      `<button class="row" data-act="newExpense"><span class="grow">Gastos<small>Toque para lançar</small></span><span class="num">${money(spent(ex))}</span></button></div></div></section>`;
  },
  calendario() {
    const first = parse(month + '-01'), n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    let cells = WD.map(w => `<span>${w}</span>`).join('') + '<i></i>'.repeat(first.getDay());
    for (let i = 1; i <= n; i++) {
      const d = `${month}-${String(i).padStart(2, '0')}`;
      const marks = [agendaOn(d).length && ['e', 'compromissos'], tasksOn(d).length && ['', 'tarefas'], db.expenses.some(e => e.date === d) && ['g', 'gastos'], db.sessions.some(s => s.date === d && s.finished) && ['t', 'treino feito']].filter(Boolean);
      cells += `<button class="day ${d === today() ? 'today' : ''} ${d === day ? 'sel' : ''}" data-act="pick" data-id="${d}" aria-pressed="${d === day}" aria-label="${esc([longDate(d), ...marks.map(x => x[1])].join(', '))}">${i}<div class="marks">${marks.map(x => `<i class="m ${x[0]}"></i>`).join('')}</div></button>`;
    }
    const ex = db.expenses.filter(e => e.date === day), done = db.sessions.filter(s => s.date === day && s.finished);
    return hero(first.toLocaleDateString('pt-BR', { month: 'long' }), null, first.getFullYear(), 'month') +
      `<div class="cal">${cells}</div><div class="key mute"><span><i class="m e"></i>Agenda</span><span><i class="m"></i>Tarefas</span><span><i class="m g"></i>Gastos</span><span><i class="m t"></i>Treino</span></div>` +
      `<h2>${esc(longDate(day))}</h2>` + agendaRows(agendaOn(day)) + '<button class="btn sec full" data-act="newEvent">Novo compromisso</button>' + quick + taskList(day) +
      (done.length ? `<h2>Treino feito</h2>${done.map(s => `<p class="sum">${esc(s.name)}</p>`).join('')}` : '') +
      (ex.length ? `<h2>Gastos, ${money(spent(ex))}</h2>` + expenseList(ex) : '') + linkRow();
  },
  gastos() {
    if (setup) return setupView();
    const list = db.expenses.filter(e => e.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date));
    const total = spent(list), left = db.budget - total;
    const cats = allCats().map(c => [c, spent(list.filter(e => e.cat === c))]).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
    return hero((total / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), db.budget ? Math.min(total / db.budget, 1) : null, monthName(month), 'month',
      `<p class="${db.budget && left < 0 ? 'over' : 'sum'}">${!db.budget ? 'reais gastos no mês' : left < 0 ? `${money(-left)} acima do limite de ${money(db.budget)}` : `reais gastos. Restam ${money(left)} de ${money(db.budget)}`}</p>`) +
      '<div class="gap"></div><button class="btn full" data-act="newExpense">Adicionar gasto</button>' +
      `<div class="pair"><button class="btn sec" data-act="statement">Importar extrato</button><button class="btn sec" data-act="budget">${db.budget ? 'Alterar limite' : 'Definir limite'}</button></div>` +
      (cats.length ? `<h2>Para onde foi</h2>${cats.map(([c, v]) => `<div class="cat"><span>${esc(c)}</span><span class="num">${money(v)}</span></div><progress max="${total}" value="${v}" aria-label="${esc(c)}"></progress>`).join('')}` : '') +
      setupRow() +
      '<h2>Lançamentos</h2>' + (list.length ? expenseDays(list) : '<p class="empty">Nenhum gasto neste mês.</p>');
  },
  treino() {
    const wd = parse(day).getDay();
    const list = [...db.workouts].sort((a, b) => b.days.includes(wd) - a.days.includes(wd));
    const hist = db.sessions.filter(s => s.finished).sort((a, b) => b.date.localeCompare(a.date));
    const mine = list.filter(w => w.days.includes(wd)), all = mine.reduce((n, w) => n + w.exercises.length, 0);
    const ok = mine.reduce((n, w) => { const s = sessionOf(w.id, day); return n + (s?.finished ? w.exercises.length : w.exercises.filter(x => s?.checked.includes(x.id)).length); }, 0);
    return hero('treino', all ? ok / all : null, `${WD[wd]}, ${dayMonth(day)}`, 'day',
      `<p class="sum">${!list.length ? 'Escolha os dias e cadastre os exercícios.' : !all ? 'Nenhum treino marcado para este dia' : ok === all ? 'Treino feito' : `${ok} de ${all} exercícios`}</p>`) +
      list.map(w => {
        const s = sessionOf(w.id, day);
        return `<section class="plan"><div class="head"><div class="grow"><h2>${esc(w.name)}</h2><span class="mute">${w.days.map(d => WD[d]).join(', ') || 'Sem dia fixo'}</span></div><button class="btn del" data-act="workout" data-id="${esc(w.id)}">Editar</button></div><div class="rows">` +
          w.exercises.map(x => {
            const load = loadOn(w, x, s), last = loadLog(w.id, x.id).filter(l => l.date < day).pop()?.load;
            return `<div class="row ${s?.checked.includes(x.id) ? 'done' : ''}"><label class="pick"><input class="check" type="checkbox" data-act="exDone" data-id="${esc(w.id)}" data-x="${esc(x.id)}" ${s?.checked.includes(x.id) ? 'checked' : ''}><span class="grow"><span class="what">${esc(x.name)}</span><small>${esc(exInfo({ ...x, load: last && showLoad(last) !== showLoad(load) ? `antes ${last}` : '' }))}</small></span></label>
              <button class="side ${load ? 'num' : 'go'}" data-act="load" data-id="${esc(w.id)}" data-x="${esc(x.id)}" aria-label="${esc(`Carga de ${x.name}: ${load || 'não informada'}`)}">${esc(load || 'Carga')}</button></div>`;
          }).join('') +
          `</div><button class="btn full ${s?.finished ? 'sec' : ''}" data-act="finish" data-id="${esc(w.id)}">${s?.finished ? 'Desfazer conclusão' : 'Concluir treino'}</button></section>`;
      }).join('') + `<div class="gap"></div><button class="btn full ${list.length ? 'sec' : ''}" data-act="newWorkout">Novo treino</button>` +
      (hist.length ? `<h2>Histórico</h2><p class="mute">Treinos neste mês: ${hist.filter(s => s.date.startsWith(today().slice(0, 7))).length}</p><div class="rows">${hist.slice(0, 20).map(s => `<div class="row"><span class="grow">${esc(s.name)}</span><span class="mute">${shortDate(s.date)}</span></div>`).join('')}</div>` : '');
  },
};

// Diminui o título só quando ele não cabe na largura.
function fitTitle(w) {
  if (!w) return;
  w.style.fontSize = '';
  const room = w.parentElement.clientWidth, full = parseFloat(getComputedStyle(w).fontSize), width = w.getBoundingClientRect().width;
  if (width > room) w.style.fontSize = Math.floor(full * room / width) + 'px';
}
const fitWord = () => fitTitle($('.word'));
let painted = { key: '', p: 0 };
function paintWord() {
  fitWord();
  const line = $('.rise');
  if (!line) { painted.key = ''; return; }
  const p = +line.dataset.p, key = tab + (tab === 'gastos' ? month : day);
  // Só anima quando o progresso muda na mesma tela.
  const bar = line.firstChild;
  bar.style.transition = 'none';
  bar.style.transform = `scaleX(${painted.key === key ? painted.p : p})`;
  bar.getBoundingClientRect();
  bar.style.transition = '';
  bar.style.transform = `scaleX(${p})`;
  painted = { key, p };
}
addEventListener('resize', fitWord);
document.fonts?.load('500 76px Grenze').then(fitWord, () => {});

// Atualização vinda da nuvem: não perde o que está sendo digitado.
function renderKeepingInput() {
  const old = $('.quick input'), text = old?.value, focus = old && document.activeElement === old;
  render();
  const now = $('.quick input');
  if (now && text) now.value = text;
  if (now && focus) now.focus();
}
// "Também no dia" fica recolhido embaixo: abre com um toque na seta ou deslizando para cima.
let alsoOpen = false;
function setAlso(on, speed = 0, left = 0) {
  alsoOpen = on;
  const s = $('.also');
  if (!s) return;
  // Gesto rápido termina mais rápido e balança mais; toque na seta usa o tempo padrão do CSS.
  const fast = speed > .3;
  s.style.setProperty('--t', fast ? `${Math.round(Math.min(on ? 420 : 240, Math.max(on ? 200 : 140, left / speed * 2)))}ms` : '');
  s.style.setProperty('--over', fast ? Math.min(1.6, 1.2 + speed * .15).toFixed(2) : '');
  s.classList.remove('drag', 'hint'); s.style.transform = $('.pull svg').style.transform = '';
  s.classList.toggle('on', on); $('#also').inert = !on;
  $('.pull').setAttribute('aria-expanded', on);
}
// O painel acompanha o dedo; ao soltar, termina de abrir ou volta, conforme a distância e a velocidade.
let swipe = null, dragEnd = 0;
document.addEventListener('touchstart', e => {
  const s = $('.also'), t = e.touches[0], inside = e.target.closest?.('.also');
  swipe = null;
  if (!s || e.touches.length > 1 || $('#dlg').open) return;
  // Fora da seta, deslizar para cima só abre no fim da página: antes disso é rolagem normal.
  const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  if (alsoOpen ? inside && $('#also').contains(e.target) && $('#also').scrollTop > 0 : !inside && !end) return;
  swipe = { x: t.clientX, y: t.clientY, open: alsoOpen, size: $('#also').offsetHeight, last: t.clientY, at: e.timeStamp, speed: 0, on: false };
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!swipe) return;
  const t = e.touches[0], dy = t.clientY - swipe.y, s = $('.also');
  if (!s || e.touches.length > 1) { if (swipe.on) setAlso(swipe.open); swipe = null; return; }
  if (!swipe.on) {
    if (Math.hypot(t.clientX - swipe.x, dy) < 6) return;
    if (Math.abs(dy) < Math.abs(t.clientX - swipe.x) * 1.5 || dy > 0 !== swipe.open) { swipe = null; return; }
    swipe.on = true; s.classList.remove('hint'); s.classList.add('drag');
  }
  if (e.cancelable) e.preventDefault();
  const ms = e.timeStamp - swipe.at;
  if (ms > 0) { swipe.speed = (t.clientY - swipe.last) / ms; swipe.last = t.clientY; swipe.at = e.timeStamp; }
  let y = (swipe.open ? 0 : swipe.size) + dy;
  y = Math.min(swipe.size, y < 0 ? y / 5 : y); // passou do topo: resiste
  s.style.transform = `translateY(${y}px)`;
  $('.pull svg').style.transform = `rotate(${180 * (1 - Math.max(0, y) / swipe.size)}deg)`;
}, { passive: false });
const drop = e => {
  const w = swipe; swipe = null;
  if (!w?.on) return;
  dragEnd = performance.now();
  const dy = e.changedTouches[0].clientY - w.y, speed = e.timeStamp - w.at > 80 ? 0 : w.speed;
  const go = e.type === 'touchend' && (w.open ? 1 : -1) * dy > 0 && (Math.abs(speed) > .3 ? speed > 0 === w.open : Math.abs(dy) > w.size * .3);
  const to = go ? !w.open : w.open, y = Math.min(w.size, Math.max(0, (w.open ? 0 : w.size) + dy));
  setAlso(to, speed < 0 === to ? Math.abs(speed) : 0, to ? y : w.size - y);
};
document.addEventListener('touchend', drop, { passive: true });
document.addEventListener('touchcancel', drop, { passive: true });
// A gravura surge uma vez ao abrir o app e, ao rolar, anda mais devagar que o resto.
const born = performance.now();
// Tamanho da letra, escolhido em cada aparelho.
const LETTER = 'organizador-letra', SIZES = [['0.9', 'Pequena'], ['1', 'Normal'], ['1.15', 'Grande'], ['1.3', 'Muito grande']];
const letter = () => { const v = localStorage.getItem(LETTER); return SIZES.some(x => x[0] === v) ? v : '1'; };
const setLetter = () => { document.documentElement.style.setProperty('--fs', letter()); fitWord(); };
setLetter();
// Sem escolha neste aparelho, o app segue a opção "Reduzir movimento" do sistema.
const MOTION = 'organizador-animacoes', less = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => less.matches && localStorage.getItem(MOTION) !== 'on';
const setMotion = () => { document.documentElement.classList.toggle('calm', calm()); $('.hero.art')?.style.setProperty('--art', 'none'); slideArt(); };
const motionHint = () => !less.matches ? 'Este aparelho permite animações.' : calm() ? 'Este aparelho pede menos movimento, então elas estão desligadas.' : 'Ligadas, mesmo com a redução de movimento deste aparelho.';
less.addEventListener('change', setMotion);
document.addEventListener('change', e => {
  if (e.target.id === 'letter') { localStorage.setItem(LETTER, e.target.value); return setLetter(); }
  if (e.target.id !== 'motion') return;
  e.target.value === 'on' ? localStorage.setItem(MOTION, 'on') : localStorage.removeItem(MOTION);
  setMotion(); $('#motionHint').textContent = motionHint();
});
let sliding = false;
function slideArt() {
  sliding = false;
  const h = $('.hero.art');
  if (!h || calm()) return;
  const y = Math.min(scrollY, 500);
  h.style.setProperty('--art', y < 0 ? `scale(${(1 - y / h.offsetHeight).toFixed(4)})` : y ? `translateY(${(y * .35).toFixed(1)}px)` : 'none');
}
addEventListener('scroll', () => { if (!sliding) { sliding = true; requestAnimationFrame(slideArt); } }, { passive: true });
setMotion();
document.body.classList.add('arrive');
setTimeout(() => document.body.classList.remove('arrive'), 1700);
let hinted = false; // a seta dá um pulinho uma única vez, ao abrir o app
// Marca um item, já salvo, e mostra o caminho: o X se desenha, o risco passa e a linha vai para o novo lugar.
function check(change) {
  const rows = () => new Map([...document.querySelectorAll('#view .row')].filter(el => el.querySelector('.check')).map(el => { const i = el.querySelector('.check'); return [`${i.dataset.id}|${i.dataset.x || ''}`, { el, on: el.classList.contains('done'), top: el.getBoundingClientRect().top }]; }));
  const old = rows();
  change(); save();
  if (calm()) return;
  const list = [...rows()].map(([k, now]) => ({ ...now, was: old.get(k) })), just = list.filter(x => x.was && x.on && !x.was.on);
  for (const x of just) x.el.classList.add('just');
  for (const { el, was, top } of list) {
    const dy = was ? was.top - top : 0;
    if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 300, delay: just.length ? 360 : 0, easing: 'cubic-bezier(.3,1.1,.4,1)', fill: 'backwards' });
  }
}
const tabAt = id => [...document.querySelectorAll('#tabs button')].findIndex(b => b.dataset.id === id);
function render() {
  $('#view').classList.remove('enter', 'ahead', 'back'); // tela refeita no meio da entrada não recomeça a animação
  const f = document.activeElement?.closest?.('#view [data-act]')?.dataset, had = f && { ...f };
  $('#tabs').hidden = needLogin();
  if (needLogin()) { setup = false; $('#view').innerHTML = loginView(); paintWord(); return; }
  $('#view').innerHTML = (locked ? '<div class="over"><b>Não consegui ler os dados salvos.</b><p>Eles não foram apagados. Restaure um backup em Ajustes.</p></div>' : '') + views[tab]();
  $('#tabs').style.setProperty('--at', tabAt(tab));
  // A tela pode ser refeita durante a entrada: a animação continua de onde estava.
  $('.hero.art')?.style.setProperty('--born', `${Math.round(born - performance.now())}ms`);
  slideArt();
  if ($('.also')) setTimeout(() => { hinted = true; }, 2500);
  document.querySelectorAll('#tabs button').forEach(b => b.dataset.id === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (had) [...document.querySelectorAll(`#view [data-act="${had.act}"]`)].find(e => e.dataset.id === had.id && e.dataset.x === had.x && e.dataset.n === had.n)?.focus({ preventScroll: true });
  paintWord();
}

let onSubmit = null, onDelete = null;
function form(title, body, submit, del, after = '') {
  onSubmit = submit; onDelete = del || null;
  $('#dlg').innerHTML = `<form data-form="dialog"><h2 id="dlgT">${esc(title)}</h2>${body}<div class="actions"><button type="button" class="btn sec" data-act="close">Cancelar</button><button class="btn">Salvar</button></div>${del ? '<button type="button" class="btn del full" data-act="delete">Excluir</button>' : ''}${after}</form>`;
  $('#dlg').showModal();
}
const opts = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');

function editTask(t) {
  form('Editar tarefa', `<label>Tarefa<input name="title" maxlength="200" value="${esc(t.title)}" required></label>
    <div class="two"><label>${t.repeat === 'none' ? 'Data' : 'Começa em'}<input type="date" name="date" min="2000-01-01" max="2099-12-31" value="${esc(t.date)}" required></label><label>Horário<input type="time" name="time" value="${esc(t.time)}"></label></div>
    <label>Repetir<select name="repeat">${opts([['none', 'Não repetir'], ['daily', 'Todo dia'], ['weekly', 'Dias da semana']], t.repeat)}</select></label>
    <div id="repDays" class="week" role="group" aria-label="Dias da semana" ${t.repeat === 'weekly' ? '' : 'hidden'}>${WD.map((d, i) => `<label><input type="checkbox" name="d${i}" ${daysOf(t).includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>`,
  f => {
    if (!f.title.trim()) return 'Escreva a tarefa';
    const days = WD.map((_, i) => i).filter(i => f['d' + i]);
    if (f.repeat === 'weekly' && !days.length) return 'Marque pelo menos um dia da semana';
    if (f.repeat === 'weekly' && days.length === 7) f.repeat = 'daily';
    // Ao mudar a data de uma tarefa única, a conclusão vai junto.
    if (t.repeat === 'none' && f.repeat === 'none' && t.done.includes(t.date)) t.done = [...new Set([...t.done.filter(d => d !== t.date), f.date])];
    if (t.repeat !== f.repeat) t.until = '';
    if (t.until && t.until < f.date) t.until = '';
    Object.assign(t, { title: f.title.trim(), date: f.date, time: f.time, repeat: f.repeat });
    if (f.repeat === 'weekly') t.days = days; else delete t.days;
    // Se ela sai da tela de agora, diz quando volta.
    if (f.repeat === 'weekly' && !occurs(t, day)) {
      let next = t.date > today() ? t.date : today();
      while (!days.includes(parse(next).getDay())) next = addDays(next, 1);
      if (!t.until) toast(`Aparece em ${weekday(next).toLowerCase()}, ${dayMonth(next)}`);
    }
  }, () => {
    if (t.repeat !== 'none' && day > t.date) {
      if (!confirm('Excluir deste dia em diante? Os dias anteriores ficam no histórico.')) return false;
      t.until = addDays(day, -1);
    } else {
      if (!confirm('Excluir esta tarefa?')) return false;
      db.tasks = db.tasks.filter(x => x !== t);
    }
  });
}
function editExpense(e) {
  const date = tab === 'gastos' ? (month === today().slice(0, 7) ? today() : month + '-01') : day;
  form(e ? 'Editar gasto' : 'Novo gasto', `<label>Valor (R$)<input name="value" data-money inputmode="numeric" placeholder="0,00" autocomplete="off" value="${e ? amountText(e.cents) : ''}" required></label>
    <label>Descrição<input name="desc" maxlength="200" value="${esc(e?.desc)}" placeholder="Opcional"></label>
    <div class="two"><label>Categoria<select name="cat">${catOpts(e?.cat || CATS[0])}</select></label><label>Data<input type="date" name="date" min="2000-01-01" max="2099-12-31" value="${esc(e?.date || date)}" required></label></div>`,
  f => {
    const c = cents(f.value);
    if (!c) return 'Digite um valor válido, como 25,90';
    const v = { cents: c, desc: f.desc.trim(), cat: f.cat, date: f.date };
    const moved = e && e.cat !== v.cat;
    if (e) Object.assign(e, v); else db.expenses.push({ id: uid(), ...v });
    if (moved) offerRule(e);
  }, e && (() => { if (!confirm('Excluir este gasto?')) return false; db.expenses = db.expenses.filter(x => x !== e); }));
}
const exRow = (x = { id: uid() }) => `<div class="ex" data-x="${esc(x.id)}"><div class="top"><input data-f="name" maxlength="100" value="${esc(x.name)}" placeholder="Exercício" aria-label="Exercício"><button type="button" class="icon" data-act="rmEx" aria-label="Remover exercício"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>
  <div class="three"><label>Séries<input data-f="sets" inputmode="numeric" maxlength="10" value="${esc(x.sets)}"></label><label>Reps<input data-f="reps" maxlength="15" value="${esc(x.reps)}"></label><label>Carga<input data-f="load" maxlength="20" value="${esc(x.load)}" placeholder="20 kg"></label></div></div>`;
function editWorkout(w) {
  form(w ? 'Editar treino' : 'Novo treino', `<label>Nome<input name="name" maxlength="100" value="${esc(w?.name)}" placeholder="Treino A: peito e tríceps" required></label>
    <span class="mute">Dias da semana</span><div class="week">${WD.map((d, i) => `<label><input type="checkbox" name="d${i}" ${w?.days.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
    <div id="exs">${(w?.exercises.length ? w.exercises : [undefined]).map(x => exRow(x)).join('')}</div><button type="button" class="btn sec full" data-act="addEx">Adicionar exercício</button>`,
  f => {
    if (!f.name.trim()) return 'Dê um nome ao treino';
    const exercises = [...document.querySelectorAll('#exs .ex')].map(el => {
      const x = { id: el.dataset.x };
      el.querySelectorAll('[data-f]').forEach(i => { x[i.dataset.f] = i.value.trim(); });
      return x;
    }).filter(x => x.name);
    if (!exercises.length) return 'Adicione pelo menos um exercício';
    const v = { name: f.name.trim(), days: WD.map((_, i) => i).filter(i => f['d' + i]), exercises };
    if (w) Object.assign(w, v); else db.workouts.push({ id: uid(), ...v });
  }, w && (() => { if (!confirm('Excluir este treino? O histórico será mantido.')) return false; db.workouts = db.workouts.filter(x => x !== w); }));
}
// Marcar um exercício guarda a carga usada no dia; desmarcar apaga esse registro.
function noteLoad(s, w, x, on) {
  s.loads ??= {};
  const load = loadOn(w, x, null), old = s.loads[x.id];
  if (on) { if (!old && load) s.loads[x.id] = load; planned.delete(planKey(w, x)); }
  else { if (old && day < today()) planned.set(planKey(w, x), old); delete s.loads[x.id]; }
}
function editLoad(w, x) {
  const s = sessionOf(w.id, day), cur = loadOn(w, x, s), num = weight(cur), unit = num?.unit || 'kg';
  const log = loadLog(w.id, x.id), nums = log.map(l => weight(l.load)).filter(l => l?.unit.toLowerCase() === unit.toLowerCase()), max = Math.max(0, ...nums.map(l => l.n));
  const free = cur && !num; // carga em texto livre: sem os botões de mais e menos
  const input = `<input name="load" maxlength="20" autocomplete="off" aria-label="Carga" value="${esc(num ? decimal(num.n) : cur)}" ${free ? '' : 'inputmode="decimal" placeholder="0"'}>`;
  const first = log[0], last = log[log.length - 1];
  form(x.name, free ? `<label>Carga${input}</label>` : `<span class="mute">Carga (${esc(unit)})</span><div class="step"><button type="button" class="btn sec" data-act="step" data-n="-2.5" aria-label="Diminuir 2,5">−</button>${input}<button type="button" class="btn sec" data-act="step" data-n="2.5" aria-label="Aumentar 2,5">+</button></div>`,
  f => {
    const text = f.load.trim(), n = weight(text);
    if (text && !free && !n) return 'Digite um número, como 32,5';
    const load = n ? `${decimal(n.n)} ${/[a-z]/i.test(text) ? n.unit : unit}` : text;
    if (didIt(s, x)) { s.loads ??= {}; if (load) s.loads[x.id] = load; else delete s.loads[x.id]; }
    else if (day < today()) planned.set(planKey(w, x), load);
    // Corrigir um treino antigo não muda a carga do próximo, se já houve outro depois.
    if (!log.some(l => l.date > day)) x.load = load;
  }, null, !log.length ? '<p class="mute log">Marque o exercício como feito para guardar a carga do dia. A evolução aparece aqui.</p>' :
    `<p class="mute log">${log.length > 1 && showLoad(first.load) !== showLoad(last.load) ? `De ${esc(showLoad(first.load))} para ${esc(showLoad(last.load))} desde ${esc(dayMonth(first.date))}` : `Registros: ${log.length}`}</p>` +
    log.slice(-8).reverse().map(l => { const v = weight(l.load), bar = max && v?.unit.toLowerCase() === unit.toLowerCase(); return `<div class="cat"><span>${esc(shortDate(l.date))}</span><span class="num">${esc(showLoad(l.load))}</span></div>${bar ? `<progress max="${max}" value="${v.n}" aria-hidden="true"></progress>` : ''}`; }).join(''));
}
function settings() {
  onSubmit = onDelete = null;
  $('#dlg').innerHTML = `<h2 id="dlgT">Ajustes e backup</h2>${accountBox()}<p>${auth ? 'Seus dados ficam neste aparelho e na sua conta.' : 'Seus dados ficam só neste aparelho.'} Exporte um backup de vez em quando e guarde em outro lugar.</p>
    <button class="btn full" data-act="export">Exportar backup</button><button class="btn sec full" data-act="import">Restaurar backup</button><button class="btn sec full" data-act="wipe">Apagar gastos</button><label class="motion">Tamanho da letra<select id="letter">${opts(SIZES, letter())}</select></label><label>Animações<select id="motion">${opts([['auto', 'Seguir o aparelho'], ['on', 'Sempre ligadas']], localStorage.getItem(MOTION) === 'on' ? 'on' : 'auto')}</select></label><p id="motionHint" class="mute" role="status">${motionHint()}</p><button class="btn del full" data-act="close">Fechar</button>`;
  $('#dlg').showModal();
}
async function exportData() {
  const text = locked ? localStorage.getItem(KEY) : JSON.stringify(db, null, 2);
  const file = new File([text], `apolo-${today()}.json`, { type: 'application/json' });
  if (/iPhone|iPad|Android/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function session(id) {
  let s = sessionOf(id, day);
  if (!s) { s = { workoutId: id, date: day, name: '', checked: [], finished: false, loads: {} }; db.sessions.push(s); }
  s.name = db.workouts.find(w => w.id === id).name;
  return s;
}
const toggle = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
const setDay = d => { day = d; month = d.slice(0, 7); render(); };

const acts = {
  also: () => { if (performance.now() - dragEnd > 350) setAlso(!alsoOpen); },
  tab: d => {
    const way = tabAt(d.id) - tabAt(tab);
    alsoOpen = setup = false; tab = d.id; render(); scrollTo(0, 0);
    // A tela nova entra pelo lado em que a aba está no menu.
    if (way) $('#view').classList.add('enter', way > 0 ? 'ahead' : 'back');
  },
  day: d => setDay(addDays(day, +d.n)),
  goToday: () => setDay(today()),
  pick: d => setDay(d.id),
  month: d => { month = addMonth(month, +d.n); day = month === today().slice(0, 7) ? today() : month + '-01'; render(); },
  done: d => check(() => { const t = db.tasks.find(x => x.id === d.id); t.done = toggle(t.done, day); }),
  lateDone: d => check(() => { const t = db.tasks.find(x => x.id === d.id); t.date = today(); t.done = [...new Set([...t.done, t.date])]; }),
  bring: d => { const t = db.tasks.find(x => x.id === d.id); t.date = today(); save(); toast('Tarefa trazida para hoje'); },
  bringAll: () => {
    const list = lateTasks();
    if (!confirm(`Trazer ${list.length} tarefas para hoje?`)) return;
    for (const t of list) t.date = today();
    save(); toast('Tarefas trazidas para hoje');
  },
  allLate: () => { allLate = true; render(); },
  task: d => editTask(db.tasks.find(x => x.id === d.id)),
  expense: d => editExpense(db.expenses.find(x => x.id === d.id)),
  newExpense: () => editExpense(),
  budget: () => form('Limite mensal', `<label>Valor (R$), ou 0 para remover<input name="value" data-money inputmode="numeric" placeholder="0,00" autocomplete="off" value="${db.budget ? amountText(db.budget) : ''}" required></label>`,
    f => { const c = cents(f.value); if (c === null) return 'Digite um valor válido'; db.budget = c; }),
  workout: d => editWorkout(db.workouts.find(x => x.id === d.id)),
  newWorkout: () => editWorkout(),
  addEx: () => { $('#exs').insertAdjacentHTML('beforeend', exRow()); $('#exs').lastElementChild.querySelector('input').focus(); },
  rmEx: (d, el) => el.closest('.ex').remove(),
  exDone: d => check(() => { const s = session(d.id); s.checked = toggle(s.checked, d.x);
    const w = db.workouts.find(x => x.id === d.id); noteLoad(s, w, w.exercises.find(x => x.id === d.x), s.checked.includes(d.x)); }),
  load: d => { const w = db.workouts.find(x => x.id === d.id); editLoad(w, w.exercises.find(x => x.id === d.x)); },
  step: d => { const i = $('#dlg [name=load]'); const w = weight(i.value), unit = /[a-z]/i.test(i.value) && w ? ' ' + w.unit : ''; i.value = decimal(Math.max(0, (w?.n || 0) + Number(d.n))) + unit; },
  finish: d => { const s = session(d.id); s.finished = !s.finished;
    // Concluir sem marcar nada vale por todos os exercícios.
    const w = db.workouts.find(x => x.id === d.id);
    for (const x of w.exercises) if (!s.checked.includes(x.id) && (!s.finished || !s.checked.length)) noteLoad(s, w, x, s.finished);
    save(); if (s.finished) toast('Treino concluído'); },
  settings, export: exportData, logout,
  syncNow: () => sync(true),
  authMode: d => { authMode = d.id; status = ''; render(); },
  noAccount: () => { localStorage.setItem(LOCAL_ONLY, '1'); render(); },
  showLogin: () => { localStorage.removeItem(LOCAL_ONLY); $('#dlg').close(); render(); },
  import: () => $('#file').click(),
  wipe: () => wipeMenu(),
  wipeNow: d => wipe(d.id),
  undo: () => undoWipe(),
  newCat: () => editCat(),
  cat: d => editCat(db.cats.find(x => x.id === d.id)),
  newRule: () => editRule(),
  rule: d => editRule(db.rules.find(x => x.id === d.id)),
  event: d => editEvent(db.events.find(x => x.id === d.id)),
  newEvent: () => editEvent(),
  link: () => linkMenu(),
  linkPick: d => linkPick(d.id),
  linkNow: (d, el) => linkNow(d.id, el),
  linkOff: d => linkOff(d.id),
  setup: () => openSetup(true),
  setupBack: () => openSetup(false),
  statement: () => $('#ofx').click(),
  close: () => $('#dlg').close(),
  delete: () => { if (onDelete && onDelete() !== false) { $('#dlg').close(); save(); } },
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el) acts[el.dataset.act](el.dataset, el);
});
// Valores em reais são digitados pelos centavos: 50 vira 0,50 e 5000 vira 50,00.
document.addEventListener('input', e => {
  const el = e.target;
  if (!el.matches('[data-money]')) return;
  const pasted = e.inputType === 'insertFromPaste' && /[.,]/.test(el.value) ? cents(el.value) : null;
  const n = pasted ?? Number(el.value.replace(/\D/g, '').slice(0, 11));
  el.value = !/\d/.test(el.value) || (!n && e.inputType?.startsWith('delete')) ? '' : amountText(n);
});
document.addEventListener('change', e => { if (e.target.matches('#dlg [name=repeat]')) $('#repDays').hidden = e.target.value !== 'weekly'; });
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  if (e.target.dataset.form === 'auth') authSubmit(f, e.target);
  else if (e.target.dataset.form === 'quick') {
    if (!f.title.trim()) return;
    db.tasks.push({ id: uid(), title: f.title.trim(), date: day, time: '', repeat: 'none', until: '', done: [] });
    save(); $('.quick input').focus();
  } else if (onSubmit) {
    const err = f.date !== undefined && !(isDate(f.date) && f.date >= '2000-01-01' && f.date <= '2099-12-31') ? 'Confira a data. O ano precisa ter 4 dígitos.' : onSubmit(f);
    if (err) return alert(err);
    $('#dlg').close(); save();
  }
});
$('#file').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  let data;
  try { const raw = JSON.parse(await file.text()); data = clean(raw); if (!raw.rules) data.rules = db.rules; if (!raw.cats) data.cats = db.cats; if (!raw.events) data.events = db.events; } catch { return alert('Este arquivo não é um backup válido. Nada foi alterado.'); }
  if (!confirm(`Restaurar ${data.tasks.length} tarefas, ${data.expenses.length} gastos e ${data.workouts.length} treinos? Isso substitui os dados atuais${auth ? ' em todos os seus aparelhos' : meta.uid ? ' e, quando você entrar na conta, os dos outros aparelhos' : ''}.`)) return;
  db = data; locked = false; $('#dlg').close(); save(); toast('Backup restaurado');
});
// Virou o dia com o app aberto: a tela acompanha. Com formulário aberto, espera fechar.
function checkDay() {
  if (lastToday === today() || $('#dlg').open) return false;
  const wasToday = day === lastToday; lastToday = today();
  if (wasToday) { day = lastToday; month = day.slice(0, 7); }
  renderKeepingInput();
  return wasToday;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(); });
setInterval(checkDay, 15000);
// Um toque dado na tela de ontem não pode valer para hoje.
for (const type of ['click', 'submit']) document.addEventListener(type, e => {
  if (checkDay()) { e.preventDefault(); e.stopImmediatePropagation(); toast('O dia virou. Confira e toque de novo.'); }
}, true);
// Traz o que outra aba gravou sem trocar os objetos que um formulário aberto está editando.
function adopt(text) {
  let raw, next;
  try { raw = JSON.parse(text); next = clean(raw); } catch { return; }
  const old = flat(db);
  for (const k of ['tasks', 'expenses', 'workouts', 'sessions']) next[k] = next[k].map(x => {
    const same = old[k === 'sessions' ? `${k}|${x.date}|${x.workoutId}` : `${k}|${x.id}`];
    if (!same) return x;
    for (const f of Object.keys(same)) delete same[f];
    return Object.assign(same, x);
  });
  db = next; meta = readMeta(raw); locked = false; renderKeepingInput();
}
addEventListener('storage', e => {
  if (e.key === AUTH) {
    const uid = auth?.uid; auth = readAuth();
    if (auth?.uid !== uid) { $('#dlg').close(); render(); }
  } else if (e.key === KEY && e.newValue) adopt(e.newValue);
});
addEventListener('pageshow', e => { const t = e.persisted && localStorage.getItem(KEY); if (t) adopt(t); });

// Chamada pelo último arquivo, quando todos já carregaram.
function startApp() {
  render();
  startSync();
  freshLink();
}
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
