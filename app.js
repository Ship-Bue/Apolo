'use strict';
const KEY = 'organizador-v1';
const CATS = ['Alimentação', 'Mercado', 'Transporte', 'Moradia', 'Contas', 'Saúde', 'Lazer', 'Compras', 'Outros'];
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const money = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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

const empty = () => ({ version: 1, tasks: [], expenses: [], workouts: [], sessions: [], budget: 0 });

// Aceita só o formato conhecido; lança erro se o arquivo não servir.
function clean(raw) {
  const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && iso(parse(v)) === v;
  const need = (ok) => { if (!ok) throw new Error('formato inválido'); };
  const amount = v => Number.isSafeInteger(v) && v >= 0;
  need(raw && raw.version === 1);
  for (const k of ['tasks', 'expenses', 'workouts', 'sessions']) need(Array.isArray(raw[k]));
  return {
    version: 1,
    budget: amount(raw.budget) ? raw.budget : 0,
    tasks: raw.tasks.map(t => {
      need(t.id && t.title && isDate(t.date));
      return { id: String(t.id), title: String(t.title), date: t.date, time: String(t.time || ''),
        repeat: ['daily', 'weekly'].includes(t.repeat) ? t.repeat : 'none',
        until: isDate(t.until) ? t.until : '', done: (Array.isArray(t.done) ? t.done : []).filter(isDate) };
    }),
    expenses: raw.expenses.map(e => {
      need(e.id && isDate(e.date) && amount(e.cents));
      return { id: String(e.id), date: e.date, cents: e.cents, desc: String(e.desc || ''), cat: CATS.includes(e.cat) ? e.cat : 'Outros' };
    }),
    workouts: raw.workouts.map(w => {
      need(w.id && w.name && Array.isArray(w.exercises));
      return { id: String(w.id), name: String(w.name), days: (Array.isArray(w.days) ? w.days : []).filter(d => Number.isInteger(d) && d >= 0 && d < 7),
        exercises: w.exercises.map(x => { need(x.id && x.name); return { id: String(x.id), name: String(x.name), sets: String(x.sets || ''), reps: String(x.reps || ''), load: String(x.load || '') }; }) };
    }),
    sessions: raw.sessions.map(s => {
      need(s.workoutId && isDate(s.date));
      return { workoutId: String(s.workoutId), date: s.date, name: String(s.name || 'Treino'), checked: (Array.isArray(s.checked) ? s.checked : []).map(String), finished: !!s.finished };
    }),
  };
}

const newMeta = () => ({ uid: '', cursor: 0, shadow: {} });
let db = empty(), meta = newMeta(); // meta: o que já foi sincronizado; salvo junto com os dados
const readMeta = r => r.sync && typeof r.sync.uid === 'string' && Number.isSafeInteger(r.sync.cursor) && r.sync.shadow ? r.sync : newMeta();
let locked = false; // dados ilegíveis: não sobrescrever
try {
  const saved = localStorage.getItem(KEY);
  if (saved) { const raw = JSON.parse(saved); db = clean(raw); meta = readMeta(raw); }
} catch { locked = true; }

let tab = 'hoje', day = today(), month = day.slice(0, 7), lastToday = day;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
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
  (t.repeat === 'daily' || (t.repeat === 'weekly' ? parse(t.date).getDay() === parse(d).getDay() : t.date === d));
const tasksOn = d => db.tasks.filter(t => occurs(t, d)).sort((a, b) =>
  t2(a, d) - t2(b, d) || (a.time || '99').localeCompare(b.time || '99'));
const t2 = (t, d) => t.done.includes(d) ? 1 : 0;
const spent = list => list.reduce((s, e) => s + e.cents, 0);
const sessionOf = (id, d) => db.sessions.find(s => s.workoutId === id && s.date === d);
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
    <button class="grow" data-act="task" data-id="${esc(t.id)}"><span class="what">${esc(t.title)}</span>${t.time || t.repeat !== 'none' ? `<small>${esc([t.time, { daily: 'todo dia', weekly: 'toda semana' }[t.repeat]].filter(Boolean).join(', '))}</small>` : ''}</button></div>`).join('')}</div>`;
}
function expenseList(list, showDate) {
  return `<div class="rows">${list.map(e => `<button class="row" data-act="expense" data-id="${esc(e.id)}">
    <span class="grow">${esc(e.desc || e.cat)}<small>${esc([showDate && shortDate(e.date), e.desc && e.cat].filter(Boolean).join(', '))}</small></span><span class="num">${money(e.cents)}</span></button>`).join('')}</div>`;
}
const quick = '<form class="quick" data-form="quick"><input name="title" maxlength="200" placeholder="Nova tarefa" aria-label="Nova tarefa" autocomplete="off" enterkeyhint="done" required><button class="btn" aria-label="Adicionar tarefa">+</button></form>';

const views = {
  hoje() {
    const list = tasksOn(day), ok = list.filter(t => t2(t, day)).length;
    const ws = db.workouts.filter(w => w.days.includes(parse(day).getDay()));
    const ex = db.expenses.filter(e => e.date === day);
    return hero(weekday(day), list.length ? ok / list.length : null, dayMonth(day), 'day',
      `<p class="sum">${!list.length ? 'Dia livre' : ok === list.length ? 'Tudo feito' : `${ok} de ${list.length} feitas`}</p>`, true) +
      quick + taskList(day) + '<h2>Também no dia</h2><div class="rows">' +
      ws.map(w => `<button class="row" data-act="tab" data-id="treino"><span class="grow">${esc(w.name)}</span><span class="${sessionOf(w.id, day)?.finished ? 'mute' : 'go'}">${sessionOf(w.id, day)?.finished ? 'Treino feito' : 'Treinar'}</span></button>`).join('') +
      `<button class="row" data-act="newExpense"><span class="grow">Gastos<small>Toque para lançar</small></span><span class="num">${money(spent(ex))}</span></button></div>`;
  },
  calendario() {
    const first = parse(month + '-01'), n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    let cells = WD.map(w => `<span>${w}</span>`).join('') + '<i></i>'.repeat(first.getDay());
    for (let i = 1; i <= n; i++) {
      const d = `${month}-${String(i).padStart(2, '0')}`;
      const marks = [tasksOn(d).length && ['', 'tarefas'], db.expenses.some(e => e.date === d) && ['g', 'gastos'], db.sessions.some(s => s.date === d && s.finished) && ['t', 'treino feito']].filter(Boolean);
      cells += `<button class="day ${d === today() ? 'today' : ''} ${d === day ? 'sel' : ''}" data-act="pick" data-id="${d}" aria-pressed="${d === day}" aria-label="${esc([longDate(d), ...marks.map(x => x[1])].join(', '))}">${i}<div class="marks">${marks.map(x => `<i class="m ${x[0]}"></i>`).join('')}</div></button>`;
    }
    const ex = db.expenses.filter(e => e.date === day), done = db.sessions.filter(s => s.date === day && s.finished);
    return hero(first.toLocaleDateString('pt-BR', { month: 'long' }), null, first.getFullYear(), 'month') +
      `<div class="cal">${cells}</div><div class="key mute"><span><i class="m"></i>Tarefas</span><span><i class="m g"></i>Gastos</span><span><i class="m t"></i>Treino</span></div>` +
      `<h2>${esc(longDate(day))}</h2>` + quick + taskList(day) +
      (done.length ? `<h2>Treino feito</h2>${done.map(s => `<p class="sum">${esc(s.name)}</p>`).join('')}` : '') +
      (ex.length ? `<h2>Gastos, ${money(spent(ex))}</h2>` + expenseList(ex) : '');
  },
  gastos() {
    const list = db.expenses.filter(e => e.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date));
    const total = spent(list), left = db.budget - total;
    const cats = CATS.map(c => [c, spent(list.filter(e => e.cat === c))]).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
    return hero((total / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), db.budget ? Math.min(total / db.budget, 1) : null, monthName(month), 'month',
      `<p class="${db.budget && left < 0 ? 'over' : 'sum'}">${!db.budget ? 'reais gastos no mês' : left < 0 ? `${money(-left)} acima do limite de ${money(db.budget)}` : `reais gastos. Restam ${money(left)} de ${money(db.budget)}`}</p>`) +
      '<div class="gap"></div><button class="btn full" data-act="newExpense">Adicionar gasto</button>' +
      `<button class="btn del full" data-act="budget">${db.budget ? 'Alterar limite mensal' : 'Definir limite mensal'}</button>` +
      (cats.length ? `<h2>Para onde foi</h2>${cats.map(([c, v]) => `<div class="cat"><span>${c}</span><span class="num">${money(v)}</span></div><progress max="${total}" value="${v}" aria-label="${c}"></progress>`).join('')}` : '') +
      '<h2>Lançamentos</h2>' + (list.length ? expenseList(list, true) : '<p class="empty">Nenhum gasto neste mês.</p>');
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
          w.exercises.map(x => `<label class="row ${s?.checked.includes(x.id) ? 'done' : ''}"><input class="check" type="checkbox" data-act="exDone" data-id="${esc(w.id)}" data-x="${esc(x.id)}" ${s?.checked.includes(x.id) ? 'checked' : ''}><span class="grow"><span class="what">${esc(x.name)}</span><small>${esc(exInfo(x))}</small></span></label>`).join('') +
          `</div><button class="btn full ${s?.finished ? 'sec' : ''}" data-act="finish" data-id="${esc(w.id)}">${s?.finished ? 'Desfazer conclusão' : 'Concluir treino'}</button></section>`;
      }).join('') + `<div class="gap"></div><button class="btn full ${list.length ? 'sec' : ''}" data-act="newWorkout">Novo treino</button>` +
      (hist.length ? `<h2>Histórico</h2><p class="mute">Treinos neste mês: ${hist.filter(s => s.date.startsWith(today().slice(0, 7))).length}</p><div class="rows">${hist.slice(0, 20).map(s => `<div class="row"><span class="grow">${esc(s.name)}</span><span class="mute">${shortDate(s.date)}</span></div>`).join('')}</div>` : '');
  },
};

// Diminui o título só quando ele não cabe na largura.
function fitWord() {
  const w = $('.word');
  if (!w) return;
  w.style.fontSize = '';
  const room = w.parentElement.clientWidth, full = parseFloat(getComputedStyle(w).fontSize), width = w.getBoundingClientRect().width;
  if (width > room) w.style.fontSize = Math.floor(full * room / width) + 'px';
}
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
function render() {
  $('#tabs').hidden = needLogin();
  if (needLogin()) { $('#view').innerHTML = loginView(); paintWord(); return; }
  $('#view').innerHTML = (locked ? '<div class="over"><b>Não consegui ler os dados salvos.</b><p>Eles não foram apagados. Restaure um backup em Ajustes.</p></div>' : '') + views[tab]();
  document.querySelectorAll('#tabs button').forEach(b => b.dataset.id === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  paintWord();
}

let onSubmit = null, onDelete = null;
function form(title, body, submit, del) {
  onSubmit = submit; onDelete = del || null;
  $('#dlg').innerHTML = `<form data-form="dialog"><h2>${esc(title)}</h2>${body}<div class="actions"><button type="button" class="btn sec" data-act="close">Cancelar</button><button class="btn">Salvar</button></div>${del ? '<button type="button" class="btn del full" data-act="delete">Excluir</button>' : ''}</form>`;
  $('#dlg').showModal();
}
const opts = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');

function editTask(t) {
  form('Editar tarefa', `<label>Tarefa<input name="title" maxlength="200" value="${esc(t.title)}" required></label>
    <div class="two"><label>${t.repeat === 'none' ? 'Data' : 'Começa em'}<input type="date" name="date" value="${esc(t.date)}" required></label><label>Horário<input type="time" name="time" value="${esc(t.time)}"></label></div>
    <label>Repetir<select name="repeat">${opts([['none', 'Não repetir'], ['daily', 'Todo dia'], ['weekly', 'Toda semana']], t.repeat)}</select></label>`,
  f => {
    if (!f.title.trim()) return 'Escreva a tarefa';
    // Ao mudar a data de uma tarefa única, a conclusão vai junto.
    if (t.repeat === 'none' && f.repeat === 'none' && t.done.length) t.done = [f.date];
    if (t.until && t.until < f.date) t.until = '';
    Object.assign(t, { title: f.title.trim(), date: f.date, time: f.time, repeat: f.repeat });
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
  form(e ? 'Editar gasto' : 'Novo gasto', `<label>Valor (R$)<input name="value" inputmode="decimal" placeholder="0,00" autocomplete="off" value="${e ? (e.cents / 100).toFixed(2).replace('.', ',') : ''}" required></label>
    <label>Descrição<input name="desc" maxlength="200" value="${esc(e?.desc)}" placeholder="Opcional"></label>
    <div class="two"><label>Categoria<select name="cat">${opts(CATS.map(c => [c, c]), e?.cat || CATS[0])}</select></label><label>Data<input type="date" name="date" value="${esc(e?.date || date)}" required></label></div>`,
  f => {
    const c = cents(f.value);
    if (!c) return 'Digite um valor válido, como 25,90';
    const v = { cents: c, desc: f.desc.trim(), cat: f.cat, date: f.date };
    if (e) Object.assign(e, v); else db.expenses.push({ id: uid(), ...v });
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
function settings() {
  onSubmit = onDelete = null;
  $('#dlg').innerHTML = `<h2>Ajustes e backup</h2>${accountBox()}<p>${auth ? 'Seus dados ficam neste aparelho e na sua conta.' : 'Seus dados ficam só neste aparelho.'} Exporte um backup de vez em quando e guarde em outro lugar.</p>
    <button class="btn full" data-act="export">Exportar backup</button><button class="btn sec full" data-act="import">Restaurar backup</button><button class="btn del full" data-act="close">Fechar</button>`;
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
  if (!s) { s = { workoutId: id, date: day, name: '', checked: [], finished: false }; db.sessions.push(s); }
  s.name = db.workouts.find(w => w.id === id).name;
  return s;
}
const toggle = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
const setDay = d => { day = d; month = d.slice(0, 7); render(); };

const acts = {
  tab: d => { tab = d.id; render(); scrollTo(0, 0); },
  day: d => setDay(addDays(day, +d.n)),
  goToday: () => setDay(today()),
  pick: d => setDay(d.id),
  month: d => { month = addMonth(month, +d.n); day = month === today().slice(0, 7) ? today() : month + '-01'; render(); },
  done: d => { const t = db.tasks.find(x => x.id === d.id); t.done = toggle(t.done, day); save(); },
  task: d => editTask(db.tasks.find(x => x.id === d.id)),
  expense: d => editExpense(db.expenses.find(x => x.id === d.id)),
  newExpense: () => editExpense(),
  budget: () => form('Limite mensal', `<label>Valor (R$), ou 0 para remover<input name="value" inputmode="decimal" autocomplete="off" value="${db.budget ? (db.budget / 100).toFixed(2).replace('.', ',') : ''}" required></label>`,
    f => { const c = cents(f.value); if (c === null) return 'Digite um valor válido'; db.budget = c; }),
  workout: d => editWorkout(db.workouts.find(x => x.id === d.id)),
  newWorkout: () => editWorkout(),
  addEx: () => { $('#exs').insertAdjacentHTML('beforeend', exRow()); $('#exs').lastElementChild.querySelector('input').focus(); },
  rmEx: (d, el) => el.closest('.ex').remove(),
  exDone: d => { const s = session(d.id); s.checked = toggle(s.checked, d.x); save(); },
  finish: d => { const s = session(d.id); s.finished = !s.finished; save(); if (s.finished) toast('Treino concluído'); },
  settings, export: exportData, logout,
  syncNow: () => sync(true),
  authMode: d => { authMode = d.id; status = ''; render(); },
  noAccount: () => { localStorage.setItem(LOCAL_ONLY, '1'); render(); },
  showLogin: () => { localStorage.removeItem(LOCAL_ONLY); $('#dlg').close(); render(); },
  import: () => $('#file').click(),
  close: () => $('#dlg').close(),
  delete: () => { if (onDelete && onDelete() !== false) { $('#dlg').close(); save(); } },
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el) acts[el.dataset.act](el.dataset, el);
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  if (e.target.dataset.form === 'auth') authSubmit(f, e.target);
  else if (e.target.dataset.form === 'quick') {
    if (!f.title.trim()) return;
    db.tasks.push({ id: uid(), title: f.title.trim(), date: day, time: '', repeat: 'none', until: '', done: [] });
    save(); $('.quick input').focus();
  } else if (onSubmit) {
    const err = onSubmit(f);
    if (err) return alert(err);
    $('#dlg').close(); save();
  }
});
$('#file').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  let data;
  try { data = clean(JSON.parse(await file.text())); } catch { return alert('Este arquivo não é um backup válido. Nada foi alterado.'); }
  if (!confirm(`Restaurar ${data.tasks.length} tarefas, ${data.expenses.length} gastos e ${data.workouts.length} treinos? Isso substitui os dados atuais${auth ? ' em todos os seus aparelhos' : ''}.`)) return;
  db = data; locked = false; $('#dlg').close(); save(); toast('Backup restaurado');
});
// Virou o dia com o app aberto em segundo plano.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || lastToday === today()) return;
  const wasToday = day === lastToday; lastToday = today();
  if (wasToday) setDay(lastToday); else render();
});
// Outra aba alterou os dados.
addEventListener('storage', e => {
  if (e.key === AUTH) { auth = readAuth(); $('#dlg').close(); render(); return; }
  if (e.key !== KEY || !e.newValue) return;
  try { const raw = JSON.parse(e.newValue); db = clean(raw); meta = readMeta(raw); locked = false; $('#dlg').close(); render(); } catch {}
});

render();
startSync();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
