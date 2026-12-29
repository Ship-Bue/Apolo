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
  ['Alimentação', /ifood|uber ?eats|restaurant|lanch|pizza|burger|padaria|\bbar\b|\bcafe\b|cafeteria|mcdonald|sorvet|acai|churrasc|\bpao\b|\bpaes\b|\balimen/],
  ['Saúde', /farma|drogari|droga ?raia|drogasil|hospital|clinica|laborator|dentista|odonto|academia|smart ?fit/],
  ['Moradia', /aluguel|condominio|imobiliaria/],
  ['Contas', /energia|eletric|\benel\b|\bcpfl\b|cemig|copel|sabesp|sanepar|saneamento|\bvivo\b|telefonica|\bclaro\b|\btim\b|internet|telecom|seguro|\biof\b|tarifa|imposto|\bdas\b|\bipva\b|\biptu\b/],
  ['Lazer', /netflix|spotify|cinema|ingresso|steam|playstation|xbox|disney|\bhbo\b|youtube|prime ?video|hotel|airbnb/],
  ['Compras', /amazon|mercado ?livre|mercadolivre|shopee|magalu|magazine|shein|aliexpress|\blojas?\b|renner|riachuelo|americanas/],
];
// Filtros: "comércio que contém este texto é desta categoria". O texto mais longo ganha.
let allRules = false;
const words = s => ` ${plain(s).replace(/\s+/g, ' ').trim()}`;
const hits = (r, desc) => words(desc).includes(words(r.match));
const ruleFor = desc => db.rules.filter(r => hits(r, desc)).sort((a, b) => b.match.length - a.match.length)[0];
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
  const list = [...db.rules].sort((a, b) => plain(a.name || a.match).localeCompare(plain(b.name || b.match))), show = allRules ? list : list.slice(0, 3);
  return `<h2>Filtros</h2>${list.length ? `<div class="rows">${show.map(r => `<button class="row" data-act="rule" data-id="${esc(r.id)}"><span class="grow">${esc(r.name || r.match)}${r.name ? `<small>${esc(r.match)}</small>` : ''}</span><span class="mute">${esc(r.cat)}</span></button>`).join('')}</div>` : '<p class="sum">Escolha a categoria de cada comércio, e os próximos extratos já vêm certos.</p>'}` +
    (list.length > show.length ? `<button class="btn del full" data-act="allRules">Ver todos (${list.length})</button>` : '') + '<button class="btn sec full" data-act="newRule">Adicionar filtro</button>';
}
function editRule(r) {
  form(r ? 'Editar filtro' : 'Novo filtro', `<label>Quando o nome tiver<input name="match" maxlength="200" value="${esc(r?.match)}" placeholder="Ex.: Padaria Central" autocomplete="off" required></label>
    <label>Usar a categoria<select name="cat">${opts([...CATS.map(c => [c, c]), [IGNORE, 'Ignorar (vem desmarcado no extrato)']], r?.cat || CATS[0])}</select></label>
    <label>Mostrar como<input name="name" maxlength="60" value="${esc(r?.name)}" placeholder="Opcional" autocomplete="off"></label>`,
  f => {
    if (plain(f.match).trim().length < 2) return 'Escreva pelo menos 2 letras do nome';
    if (r) db.rules = db.rules.filter(x => x.id !== r.id);
    const now = setRule(f.match, f.cat, f.name), old = outdated(now);
    if (old.length && confirm(`Mudar também ${plural(old.length)} já ${old.length > 1 ? 'feitos' : 'feito'} para "${now.cat}"?`)) for (const e of old) e.cat = now.cat;
    toast('Filtro salvo');
  }, r && (() => { if (!confirm('Excluir este filtro? Os lançamentos já feitos não mudam.')) return false; db.rules = db.rules.filter(x => x.id !== r.id); }));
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
  if (!list.length) return alert(`Nenhum gasto novo neste extrato. ${notes}`.trim());
  form('Importar extrato', `<p class="mute">Confira antes de adicionar. ${esc(notes)}</p><div class="rows stmt">${list.map((x, i) => `<div class="row"><div class="grow">
      <label class="pick"><input class="check" type="checkbox" name="on${i}" data-cents="${x.cents}" ${x.why ? '' : 'checked'}><span class="grow"><span class="what">${esc(showDesc(x.desc) || 'Sem descrição')}</span><small>${esc([shortDate(x.date), x.why].filter(Boolean).join(', '))}</small></span><span class="num">${money(x.cents)}</span></label>
      <select name="cat${i}" aria-label="${esc(`Categoria de ${x.desc || 'gasto'}`)}">${opts(CATS.map(c => [c, c]), x.cat)}</select></div></div>`).join('')}</div>` +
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
