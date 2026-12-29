'use strict';
// Importa gastos de extratos OFX. O arquivo é lido só neste aparelho.
const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Alguns bancos usam UTF-8 e outros o padrão antigo do Windows, nem sempre como o cabeçalho diz.
function ofxText(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}
// "-1234.56", "-1.234,56" e "-1,234.56" viram centavos com sinal; devolve null se for inválido.
function ofxCents(text) {
  const s = String(text).replace(/[\sR$]/g, ''), m = /^([+-]?)(\d[\d.,]*)$/.exec(s);
  if (!m) return null;
  const cut = Math.max(m[2].lastIndexOf('.'), m[2].lastIndexOf(',')), dec = cut < 0 ? '' : m[2].slice(cut + 1);
  const isDec = cut >= 0 && dec.length !== 3;
  const n = Number((isDec ? m[2].slice(0, cut) : m[2]).replace(/[.,]/g, '') + '.' + (isDec ? dec || '0' : '0'));
  const c = Math.round(n * 100);
  return Number.isSafeInteger(c) ? (m[1] === '-' ? -c : c) : null;
}
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
// Lê os lançamentos; lança erro se o arquivo não for OFX.
function parseOfx(text) {
  if (!/<OFX>/i.test(text)) throw new Error('formato inválido');
  const unesc = s => s.replace(/&(lt|gt|quot|apos|nbsp);/gi, (_, n) => ({ lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[n.toLowerCase()])
    .replace(/&#(\d{1,6});/g, (_, n) => String.fromCodePoint(Math.min(+n, 0x10ffff))).replace(/&amp;/gi, '&');
  const tag = (s, n) => unesc(new RegExp(`<${n}>([^<\\r\\n]*)`, 'i').exec(s)?.[1] || '').replace(/\s+/g, ' ').trim();
  const out = [], seen = {}; let bad = 0;
  // Cada conta ou cartão do arquivo é um bloco separado.
  for (const part of text.split(/(?=<(?:CC)?STMTRS>)/i)) {
    const card = /^<CCSTMTRS>/i.test(part), account = tag(part, 'ACCTID');
    const rows = part.split(/<STMTTRN>/i).slice(1).map(s => s.split(/<\/(?:STMTTRN|BANKTRANLIST)>/i)[0]).map(s => {
      const d = tag(s, 'DTPOSTED'), memo = tag(s, 'MEMO'), name = tag(s, 'NAME');
      return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, value: ofxCents(tag(s, 'TRNAMT')), type: tag(s, 'TRNTYPE').toUpperCase(), fit: tag(s, 'FITID'),
        text: memo && name && !plain(memo).includes(plain(name)) ? `${name} - ${memo}` : memo || name };
    });
    // Há bancos que mandam tudo positivo e só dizem no tipo que é débito.
    if (!rows.some(r => r.value < 0)) for (const r of rows) if (r.type === 'DEBIT') r.value = -r.value;
    for (const r of rows) {
      if (!r.value || !isDate(r.date) || r.date < '2000-01-01' || r.date > '2099-12-31') { if (r.value !== 0) bad++; continue; }
      // O mesmo lançamento gera sempre o mesmo id, e assim não entra duas vezes. Compras idênticas no arquivo são contadas.
      const key = [account, r.fit, r.date, r.value, r.text].join('|'), n = seen[key] = (seen[key] || 0) + 1;
      out.push({ ...r, card, id: 'ofx-' + hash(`${key}|${n}`) });
    }
  }
  return { rows: out, bad };
}
// "Transferência enviada pelo Pix - Fulano - CPF - banco e conta" vira "Pix para Fulano", sem guardar CPF nem conta.
function shortMemo(text) {
  const p = text.split(' - ').map(s => s.trim()), head = plain(p[0]);
  let s = text;
  if (p[1] && /pix/.test(head) && /envi|transf/.test(head)) s = `Pix para ${p[1]}`;
  else if (p[1] && /^transferencia/.test(head)) s = `Transferência para ${p[1]}`;
  else if (p[1] && /^compra (no|de|com|em) /.test(head)) s = p.slice(1).join(' - ');
  else if (p[1] && /^pagamento de boleto/.test(head)) s = `Boleto ${p.slice(1).join(' - ')}`;
  return s.slice(0, 200);
}
const GUESS = [
  ['Mercado', /mercad(?!o? ?(livre|pago))|atacad|carrefour|assai|hortifruti|sacolao|acougue|pao de acucar/],
  ['Transporte', /\buber(?! ?eats)|\b99 ?(app|pop|tax|\*)|\bposto\b|combustiv|ipiranga|\bshell\b|estaciona|pedagio|sem parar|\bmetro\b|\bcptm\b|onibus/],
  ['Alimentação', /ifood|uber ?eats|restaurant|lanch|pizza|burger|padaria|\bbar\b|\bcafe\b|cafeteria|mcdonald|sorvet|acai|churrasc|\bpao\b|\bpaes\b|\balimen|panific/],
  ['Saúde', /farma|drogari|droga ?raia|drogasil|hospital|clinica|laborator|dentista|odonto|academia|smart ?fit/],
  ['Moradia', /aluguel|condominio|imobiliaria/],
  ['Contas', /energia|eletric|\benel\b|\bcpfl\b|cemig|copel|sabesp|sanepar|saneamento|\bvivo\b|telefonica|\bclaro\b|\btim\b|internet|telecom|seguro|\biof\b|tarifa|imposto|\bdas\b|\bipva\b|\biptu\b/],
  ['Lazer', /netflix|spotify|cinema|ingresso|steam|playstation|xbox|disney|\bhbo\b|youtube|prime ?video|hotel|airbnb/],
  ['Compras', /amazon|mercado ?livre|mercadolivre|shopee|magalu|magazine|shein|aliexpress|\blojas?\b|renner|riachuelo|americanas/],
];
// Filtros: "comércio que contém este texto é desta categoria". O texto mais longo ganha.
const words = s => ` ${plain(s).replace(/\s+/g, ' ').trim()}`;
const hits = (r, desc) => words(desc).includes(words(r.match));
// Guarda a resposta de cada nome enquanto os filtros forem os mesmos: a tela pergunta isso para todos os lançamentos.
let known = { rules: null, n: 0, by: new Map() };
function ruleFor(desc) {
  if (known.rules !== db.rules || known.n !== db.rules.length) known = { rules: db.rules, n: db.rules.length, by: new Map() };
  if (!known.by.has(desc)) known.by.set(desc, db.rules.filter(r => hits(r, desc)).sort((a, b) => b.match.length - a.match.length)[0]);
  return known.by.get(desc);
}
const guessCat = desc => { const c = ruleFor(desc)?.cat; return c && c !== IGNORE ? c : GUESS.find(g => g[1].test(plain(desc)))?.[0] || 'Outros'; };
// Nome bonito escolhido no filtro. Só na tela: o nome original continua guardado, para o filtro achar.
const showDesc = desc => (desc && ruleFor(desc)?.name) || desc;
function setRule(match, cat, name = ruleFor(match)?.name || '') {
  const r = { id: 'r-' + hash(words(match)), match: match.trim(), cat, name: name.trim() };
  db.rules = [...db.rules.filter(x => x.id !== r.id), r];
  return r;
}
// Lançamentos já feitos que o filtro mudaria de categoria.
const outdated = r => r.cat === IGNORE ? [] : db.expenses.filter(e => e.cat !== r.cat && ruleFor(e.desc) === r);
const plural = n => n > 1 ? `${n} lançamentos` : '1 lançamento';
function offerRule(e) {
  if (!e.desc || ruleFor(e.desc)?.cat === e.cat) return;
  const same = db.expenses.filter(x => x.cat !== e.cat && words(x.desc) === words(e.desc));
  if (!confirm(`Usar sempre "${e.cat}" para "${e.desc}"?${same.length ? ` Isso também muda ${plural(same.length)} com esse nome.` : ''}`)) return;
  setRule(e.desc, e.cat);
  for (const x of same) x.cat = e.cat;
  toast('Filtro salvo');
}
function rulesList() {
  const list = [...db.rules].sort((a, b) => plain(a.name || a.match).localeCompare(plain(b.name || b.match)));
  return `<h2>Filtros</h2><p class="sum">Escolha a categoria de cada comércio, e os próximos extratos já vêm certos.</p><button class="btn sec full" data-act="newRule">Adicionar filtro</button>` +
    (list.length ? `<div class="rows after">${list.map(r => `<button class="row" data-act="rule" data-id="${esc(r.id)}"><span class="grow">${esc(r.name || r.match)}${r.name ? `<small>${esc(r.match)}</small>` : ''}</span><span class="mute">${esc(r.cat)}</span></button>`).join('')}</div>` : '');
}
// Filtros e categorias ficam numa tela à parte, para a aba Gastos mostrar só os gastos.
let setupFrom = 0;
const setupRow = () => `<div class="rows after"><button class="row" data-act="setup"><span class="grow">Filtros e categorias<small>${db.rules.length === 1 ? '1 filtro' : `${db.rules.length} filtros`}, ${db.cats.length === 1 ? '1 categoria criada' : `${db.cats.length} categorias criadas`}</small></span><span class="go">Abrir</span></button></div>`;
const setupView = () => `<header class="hero"><div class="bar"><button class="return" data-act="setupBack"><svg viewBox="0 0 24 24"><path d="${ICON.prev}"/></svg>Gastos</button></div><h1 class="word">Categorias</h1></header>` + catsList() + rulesList();
function openSetup(on) {
  if (on) setupFrom = scrollY;
  setup = on; render(); scrollTo(0, on ? 0 : setupFrom);
  $('#view').classList.add('enter', on ? 'ahead' : 'back');
  $(on ? '[data-act=setupBack]' : '[data-act=setup]').focus({ preventScroll: true });
}
// Categorias fixas, as criadas e as que só aparecem em algum gasto; "Outros" fica no fim.
const NEW = '+';
function allCats() {
  const mine = [...new Set([...db.cats.map(c => c.name), ...db.expenses.map(e => e.cat), ...db.rules.map(r => r.cat)])];
  return [...CATS.slice(0, -1), ...mine.filter(c => !CATS.includes(c) && c !== IGNORE).sort((a, b) => plain(a).localeCompare(plain(b))), 'Outros'];
}
const catOpts = (cur, more = []) => opts([...allCats().map(c => [c, c]), ...more, [NEW, '+ Nova categoria']], cur);
const findCat = name => allCats().find(c => words(c) === words(name));
const badCat = name => !plain(name).trim() ? 'Dê um nome à categoria' : [plain(IGNORE), NEW].includes(plain(name).trim()) ? 'Este nome não pode ser usado' : '';
const addCat = name => { const c = { id: 'c-' + hash(words(name)), name: catName(name) }; db.cats = [...db.cats.filter(x => x.id !== c.id), c]; return c.name; };
// "+ Nova categoria" escolhida em qualquer lista: cria na hora e já deixa selecionada.
function pickNew(sel) {
  const was = sel.dataset.was || sel.querySelector('option[selected]')?.value || CATS[0], name = locked ? null : prompt('Nome da nova categoria');
  sel.value = was;
  if (locked) return toast('Dados ilegíveis: restaure um backup antes de continuar');
  if (name === null) return;
  const bad = badCat(name);
  if (bad) return alert(bad);
  let cat = findCat(name);
  if (!cat) {
    cat = addCat(name); persist(); syncSoon();
    for (const s of document.querySelectorAll('#dlg select')) { const o = s.querySelector(`option[value="${NEW}"]`); if (o) o.before(new Option(cat, cat)); }
  }
  sel.value = cat;
}
function catsList() {
  const list = [...db.cats].sort((a, b) => plain(a.name).localeCompare(plain(b.name)));
  return `<h2>Criadas por você</h2>${list.length ? `<div class="rows">${list.map(c => { const n = db.expenses.filter(e => e.cat === c.name).length; return `<button class="row" data-act="cat" data-id="${esc(c.id)}"><span class="grow">${esc(c.name)}</span><span class="mute">${n === 1 ? '1 gasto' : `${n} gastos`}</span></button>`; }).join('')}</div>` : '<p class="sum">Crie as suas, além das que já vêm prontas.</p>'}<button class="btn sec full" data-act="newCat">Adicionar categoria</button>`;
}
function editCat(c) {
  const move = to => { for (const x of [...db.expenses, ...db.rules]) if (x.cat === c.name) x.cat = to; db.cats = db.cats.filter(x => x.id !== c.id); };
  form(c ? 'Editar categoria' : 'Nova categoria', `<label>Nome<input name="name" maxlength="40" value="${esc(c?.name)}" placeholder="Ex.: Pets" autocomplete="off" required></label>`,
  f => {
    const bad = badCat(f.name), same = findCat(f.name);
    if (bad) return bad;
    if (same && same !== c?.name && (c || CATS.includes(same) || db.cats.some(x => x.name === same))) return `A categoria "${same}" já existe`;
    if (c) move(catName(f.name));
    addCat(f.name); toast('Categoria salva');
  }, c && (() => {
    const n = db.expenses.filter(e => e.cat === c.name).length, k = db.rules.filter(r => r.cat === c.name).length;
    const what = [n && (n > 1 ? `${n} gastos` : '1 gasto'), k && (k > 1 ? `${k} filtros` : '1 filtro')].filter(Boolean).join(' e ');
    if (!confirm(`Excluir a categoria "${c.name}"?${what ? ` ${what} ${n + k > 1 ? 'vão' : 'vai'} para Outros.` : ''}`)) return false;
    move('Outros');
  }));
}
function editRule(r) {
  form(r ? 'Editar filtro' : 'Novo filtro', `<label>Quando o nome tiver<input name="match" maxlength="200" value="${esc(r?.match)}" placeholder="Ex.: Padaria Central" autocomplete="off" required></label>
    <label>Usar a categoria<select name="cat">${catOpts(r?.cat || CATS[0], [[IGNORE, 'Ignorar (vem desmarcado no extrato)']])}</select></label>
    <label>Mostrar como<input name="name" maxlength="60" value="${esc(r?.name)}" placeholder="Opcional" autocomplete="off"></label>`,
  f => {
    if (plain(f.match).trim().length < 2) return 'Escreva pelo menos 2 letras do nome';
    if (r) db.rules = db.rules.filter(x => x.id !== r.id);
    const now = setRule(f.match, f.cat, f.name), old = outdated(now);
    if (old.length && confirm(`Mudar também ${plural(old.length)} já ${old.length > 1 ? 'feitos' : 'feito'} para "${now.cat}"?`)) for (const e of old) e.cat = now.cat;
    toast('Filtro salvo');
  }, r && (() => { if (!confirm('Excluir este filtro? Os lançamentos já feitos não mudam.')) return false; db.rules = db.rules.filter(x => x.id !== r.id); }));
}
// Apagar gastos de uma vez: só o mês aberto ou todos. Filtros, categorias e limite ficam.
let wiped = null;
const wipeList = id => id === 'all' ? db.expenses : db.expenses.filter(e => e.date.startsWith(id));
const wipeText = l => `${l.length === 1 ? '1 gasto' : `${l.length} gastos`}, ${money(spent(l))}`;
function wipeMenu() {
  if (locked) return alert('Os dados deste aparelho não puderam ser lidos. Restaure um backup antes.');
  if (!db.expenses.length) return alert('Não há gastos para apagar.');
  const mine = wipeList(month), name = monthName(month).toLowerCase();
  onSubmit = onDelete = null;
  $('#dlg').close();
  $('#dlg').innerHTML = `<h2 id="dlgT">Apagar gastos</h2><p>Filtros, categorias e limite mensal continuam salvos.</p>
    <h2 class="sub">Só ${esc(name)}</h2><p class="mute">${mine.length ? wipeText(mine) : 'Nenhum gasto neste mês'}</p>${mine.length ? `<button class="btn sec full" data-act="wipeNow" data-id="${month}">Apagar ${esc(name)}</button>` : ''}
    <h2 class="sub">Todos os meses</h2><p class="mute">${wipeText(db.expenses)}</p><button class="btn sec full" data-act="wipeNow" data-id="all">Apagar todos os gastos</button>
    <button class="btn del full" data-act="close">Cancelar</button>`;
  $('#dlg').showModal();
}
function wipe(id) {
  const list = wipeList(id);
  if (!list.length || !confirm(`Apagar ${id === 'all' ? 'TODOS os gastos, de todos os meses' : `os gastos de ${monthName(id).toLowerCase()}`} (${wipeText(list)})?${auth || meta.uid ? ' Eles somem de todos os seus aparelhos.' : ''}`)) return;
  const gone = new Set(list);
  wiped = { list, uid: meta.uid };
  db.expenses = db.expenses.filter(e => !gone.has(e));
  $('#dlg').close(); save();
  toast(list.length === 1 ? '1 gasto apagado' : `${list.length} gastos apagados`);
  const t = $('#toast');
  t.insertAdjacentHTML('beforeend', '<button data-act="undo">Desfazer</button>'); t.classList.add('act');
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.classList.remove('on', 'act'); wiped = null; }, 10000);
}
function undoWipe() {
  const w = wiped; wiped = null;
  if (!w || w.uid !== meta.uid) return toast('Não dá mais para desfazer');
  const have = new Set(db.expenses.map(e => e.id));
  db.expenses.push(...w.list.filter(e => !have.has(e.id)));
  save(); toast('Gastos de volta');
}
// Por que um lançamento vem desmarcado, ou '' se for um gasto comum.
function skipWhy(r) {
  const t = plain(r.text);
  if (ruleFor(shortMemo(r.text))?.cat === IGNORE) return 'Ignorado pelo filtro';
  if (!r.card && /(pagamento|pagto|pgto).{0,12}fatura|fatura.{0,12}cartao/.test(t)) return 'Pagamento de fatura';
  if (!r.card && /\baplicacao\b|\brdb\b|caixinha|dinheiro guardado|\bcdb\b/.test(t)) return 'Dinheiro guardado';
  return '';
}
function stmtTotal() {
  const on = [...document.querySelectorAll('#dlg .stmt input:checked')], sum = on.reduce((s, i) => s + Number(i.dataset.cents), 0);
  $('#dlg .actions .btn:not(.sec)').textContent = on.length ? `Adicionar ${on.length}` : 'Adicionar';
  $('#stmtSum').textContent = on.length ? `Marcados: ${on.length}, ${money(sum)}` : 'Nenhum gasto marcado';
}
function reviewStatement(all, bad) {
  const have = new Set(db.expenses.map(e => e.id)), ids = new Set();
  const uniq = all.filter(r => !ids.has(r.id) && ids.add(r.id)), out = uniq.filter(r => r.value < 0);
  const back = uniq.filter(r => r.value > 0 && /estorn|reembols|devolu/.test(plain(r.text)));
  const manual = db.expenses.filter(e => !e.id.startsWith('ofx-')), near = (a, b) => Math.abs(parse(a) - parse(b)) < 1.5 * 864e5;
  const list = out.filter(r => !have.has(r.id)).sort((a, b) => b.date.localeCompare(a.date)).map(r => {
    const desc = shortMemo(r.text), i = manual.findIndex(e => e.cents === -r.value && near(e.date, r.date));
    const twin = i >= 0 && manual.splice(i, 1)[0]; // cada gasto digitado à mão casa com um só lançamento
    return { id: r.id, date: r.date, cents: -r.value, desc, cat: guessCat(desc), why: skipWhy(r) || (twin ? `Parecido com ${twin.desc || twin.cat}, já lançado` : '') };
  });
  const old = out.length - list.length;
  const notes = [old && `${old} já ${old > 1 ? 'tinham sido importados' : 'tinha sido importado'}.`, bad && `${bad} não ${bad > 1 ? 'puderam ser lidos' : 'pôde ser lido'}.`].filter(Boolean).join(' ');
  if (!list.length) {
    // Diz em que mês eles estão e abre o mais recente: a fatura costuma ser de meses anteriores.
    const months = [...new Set(db.expenses.filter(e => ids.has(e.id)).map(e => e.date.slice(0, 7)))].sort();
    if (months.length) { month = months[months.length - 1]; day = month === today().slice(0, 7) ? today() : month + '-01'; render(); }
    return alert(`Nenhum gasto novo neste extrato. ${notes}${months.length ? ` Veja em ${months.map(m => monthName(m).toLowerCase()).join(' e ')}.` : ''}`.trim());
  }
  form('Importar extrato', `<p class="mute">Confira antes de adicionar. ${esc(notes)}</p><div class="rows stmt">${list.map((x, i) => `<div class="row"><div class="grow">
      <label class="pick"><input class="check" type="checkbox" name="on${i}" data-cents="${x.cents}" ${x.why ? '' : 'checked'}><span class="grow"><span class="what">${esc(showDesc(x.desc) || 'Sem descrição')}</span><small>${esc([shortDate(x.date), x.why].filter(Boolean).join(', '))}</small></span><span class="num">${money(x.cents)}</span></label>
      <select name="cat${i}" aria-label="${esc(`Categoria de ${x.desc || 'gasto'}`)}">${catOpts(x.cat)}</select></div></div>`).join('')}</div>` +
    (back.length ? `<p class="mute log">Estornos neste extrato, que não são descontados: ${esc(back.map(r => `${shortMemo(r.text)} (${money(r.value)})`).join('; '))}. Se a compra já foi lançada, exclua.</p>` : '') +
    '<p id="stmtSum" class="sum" role="status"></p>',
  f => {
    const now = new Set(db.expenses.map(e => e.id)), add = list.map((x, i) => ({ ...x, cat: f['cat' + i], on: f['on' + i] })).filter(x => x.on);
    if (!add.length) return 'Marque pelo menos um gasto';
    for (const { id, date, cents, desc, cat } of add) if (!now.has(id)) db.expenses.push({ id, date, cents, desc, cat });
    // Categorias trocadas na lista viram filtro, se a pessoa quiser. Uma pergunta só para todas.
    const moved = [...new Map(add.filter(x => x.desc && x.cat !== list.find(y => y.id === x.id).cat).map(x => [words(x.desc), x])).values()];
    if (moved.length && confirm(`Usar sempre estas categorias?\n\n${moved.map(x => `${x.desc}: ${x.cat}`).join('\n')}`)) for (const x of moved) setRule(x.desc, x.cat);
    // Mostra o mês do gasto mais recente que entrou.
    month = add[0].date.slice(0, 7); day = month === today().slice(0, 7) ? today() : month + '-01';
    toast(add.length > 1 ? `${add.length} gastos adicionados` : 'Gasto adicionado');
  });
  $('#dlg form').classList.add('review');
  stmtTotal();
}
document.addEventListener('change', e => {
  if (e.target.matches('#dlg select')) { if (e.target.value === NEW) pickNew(e.target); e.target.dataset.was = e.target.value; }
  const row = e.target.closest('.stmt .row');
  if (!row) return;
  // Trocar a categoria vale para os outros itens do mesmo comércio na lista.
  const name = x => words(x.querySelector('.what').textContent);
  if (e.target.matches('select')) for (const x of document.querySelectorAll('.stmt .row')) if (name(x) === name(row)) x.querySelector('select').value = e.target.value;
  stmtTotal();
});
$('#ofx').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  if (locked) return alert('Os dados deste aparelho não puderam ser lidos. Restaure um backup antes de importar.');
  const rows = []; let bad = 0;
  for (const f of files) {
    try {
      if (f.size > 5e6) throw new Error('grande demais');
      const r = parseOfx(ofxText(await f.arrayBuffer())); rows.push(...r.rows); bad += r.bad;
    } catch { return alert(`"${f.name}" não é um extrato OFX. No app do banco, exporte o extrato no formato OFX. Nada foi alterado.`); }
  }
  reviewStatement(rows, bad);
});
