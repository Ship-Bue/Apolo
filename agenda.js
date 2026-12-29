'use strict';
// Calendário pessoal: compromissos criados aqui e, se a pessoa quiser, os da Apple e do Google, só para ver.
function eventOn(e, d) {
  if (d < e.date || e.repeat === 'none') return d === e.date;
  if (e.repeat === 'weekly') return parse(d).getDay() === parse(e.date).getDay();
  if (e.repeat === 'yearly' && d.slice(5, 7) !== e.date.slice(5, 7)) return false;
  // Dia 31, ou 29 de fevereiro, cai no último dia quando o mês é mais curto.
  const last = new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate();
  return +d.slice(8) === Math.min(+e.date.slice(8), last);
}
// Agendas conectadas: ficam só neste aparelho e são baixadas de novo de tempos em tempos.
const LINK = 'organizador-agenda', FROM = { apple: 'Apple', google: 'Google' };
const GOOGLE = /^https:\/\/calendar\.google\.com\/calendar\/ical\/[^/\s]+\/(private-[^/\s]+|public)\/basic\.ics$/;
let link = null, linkDays = new Map(), linkTry = 0, linking = false; // link: { uid, apple: { at, events }, google: { at, events, url } }
function setLink(v) {
  link = v; linkDays = new Map();
  const seen = new Set();
  for (const id in FROM) {
    // O mesmo compromisso nas duas agendas aparece uma vez só.
    const mine = (v?.[id]?.events || []).map(e => [[e.title, e.date, e.time, e.end, e.to].join('|'), e]).filter(([k]) => !seen.has(k));
    for (const [k, e] of mine) {
      seen.add(k);
      for (let d = e.date, n = 0; d <= e.end && n < 60; d = addDays(d, 1), n++) {
        if (!linkDays.has(d)) linkDays.set(d, []);
        linkDays.get(d).push({ title: e.title, place: e.place, from: e.from || FROM[id], time: d === e.date ? e.time : '', to: d === e.end && (d === e.date || e.to) ? e.to : '' });
      }
    }
  }
}
function saveLink(v) {
  setLink(v && Object.keys(FROM).some(id => v[id]) ? v : null);
  try { link ? localStorage.setItem(LINK, JSON.stringify(link)) : localStorage.removeItem(LINK); } catch { toast('Sem espaço para guardar a agenda neste aparelho'); }
}
const cleanLink = l => (Array.isArray(l) ? l : []).slice(0, 3000).filter(x => x && isDate(x.inicio)).map(x => {
  const s = v => typeof v === 'string' ? v.trim().slice(0, 200) : '', hm = v => HM.test(v) ? v : '';
  return { title: s(x.titulo) || 'Sem título', date: x.inicio, end: isDate(x.fim) && x.fim > x.inicio ? x.fim : x.inicio, time: hm(x.hora), to: hm(x.hora) && hm(x.ate), place: s(x.local), from: s(x.calendario) };
});
try {
  const l = JSON.parse(localStorage.getItem(LINK));
  if (l && Object.keys(FROM).every(id => !l[id] || (Array.isArray(l[id].events) && l[id].events.every(e => isDate(e.date) && isDate(e.end))))) setLink(l);
} catch {}
const linked = id => !!(cloud && auth && link && link.uid === auth.uid && (id ? link[id] : link.apple || link.google));
// url: endereço secreto do Google, usado só ao conectar; depois vale o que ficou guardado.
async function pullLink(id, first, url = link?.[id]?.url) {
  if (linking) return;
  linking = true; linkTry = Date.now();
  try {
    const uid = auth.uid, r = await api(`/functions/v1/${CLOUD.agenda}`, { method: 'POST', token: await token(), wait: 60000, body: { tipo: id, hoje: today(), fuso: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(id === 'google' && { link: url }) } });
    if (auth?.uid !== uid || (!first && !linked(id))) return; // saiu da conta ou desconectou enquanto esperava
    saveLink({ ...(link?.uid === uid ? link : {}), uid, [id]: { at: Date.now(), events: cleanLink(r?.eventos), ...(url && { url }) } });
    if (first) { $('#dlg').close(); toast(`Agenda ${id === 'apple' ? 'da Apple' : 'do Google'} atualizada`); }
    if (!$('#dlg').open) renderKeepingInput();
  } catch (e) {
    if (first) alert(e.slow ? `${id === 'apple' ? 'A Apple' : 'O Google'} demorou mais de um minuto para responder. Tente de novo mais tarde.` : e.offline ? navigator.onLine ? 'Não consegui falar com a função da agenda. Recarregue a página e tente de novo.' : 'Você está sem internet.' : e.status === 404 ? 'Falta publicar a função "agenda" no Supabase.' : e.message);
  } finally { linking = false; }
}
async function freshLink() {
  if (document.hidden || Date.now() - linkTry < 15 * 60000) return;
  for (const id in FROM) if (linked(id) && Date.now() - link[id].at > 15 * 60000) await pullLink(id);
}
document.addEventListener('visibilitychange', freshLink);
setInterval(freshLink, 60000);

const agendaOn = d => [...db.events.filter(e => eventOn(e, d)), ...(linked() && linkDays.get(d) || [])].sort((a, b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
const agendaRows = list => !list.length ? '' : `<div class="rows agenda">${list.map(e => {
  const more = [e.place, e.id ? REPEAT[e.repeat] : e.from].filter(Boolean).join(', ');
  const body = `<span class="hour">${e.time ? esc(e.time) + (e.to ? `<small>${esc(e.to)}</small>` : '') : e.to ? `<small>até</small>${esc(e.to)}` : 'Dia todo'}</span><span class="grow">${esc(e.title)}${more ? `<small>${esc(more)}</small>` : ''}</span>`;
  return e.id ? `<button class="row" data-act="event" data-id="${esc(e.id)}">${body}</button>` : `<div class="row">${body}</div>`;
}).join('')}</div>`;
function editEvent(e) {
  form(e ? 'Editar compromisso' : 'Novo compromisso', `<label>Compromisso<input name="title" maxlength="200" value="${esc(e?.title)}" placeholder="Ex.: Consulta" autocomplete="off" required></label>
    <div class="two"><label>Data<input type="date" name="date" min="2000-01-01" max="2099-12-31" value="${esc(e?.date || day)}" required></label><label>Repetir<select name="repeat">${opts([['none', 'Não repetir'], ['weekly', 'Toda semana'], ['monthly', 'Todo mês'], ['yearly', 'Todo ano']], e?.repeat || 'none')}</select></label></div>
    <div class="two"><label>Começa<input type="time" name="time" value="${esc(e?.time)}"></label><label>Termina<input type="time" name="to" value="${esc(e?.to)}"></label></div>
    <label>Local<input name="place" maxlength="200" value="${esc(e?.place)}" placeholder="Opcional" autocomplete="off"></label>`,
  f => {
    if (!f.title.trim()) return 'Escreva o compromisso';
    if (f.to && !f.time) return 'Coloque também a hora em que começa';
    if (f.to && f.to <= f.time) return 'O fim precisa ser depois do começo';
    const v = cleanEvent({ ...f, id: e?.id || 'e-' + uid() });
    db.events = [...db.events.filter(x => x.id !== v.id), v];
    // Mostra o dia em que ele ficou, se o dia aberto não for um deles.
    if (!eventOn(v, day)) { day = v.date; month = day.slice(0, 7); }
    toast('Compromisso salvo');
  }, e && (() => { if (!confirm(e.repeat === 'none' ? 'Excluir este compromisso?' : 'Excluir este compromisso e todas as repetições?')) return false; db.events = db.events.filter(x => x.id !== e.id); }));
}
const linkAt = id => { const t = new Date(link[id].at), d = iso(t); return `Conectada, atualizada ${d === today() ? 'às' : `em ${shortDate(d)}, às`} ${t.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; };
const linkRow = () => !cloud ? '' : `<div class="rows after"><button class="row" data-act="link"><span class="grow">Outras agendas<small>${linked() ? `${Object.keys(FROM).filter(linked).map(id => FROM[id]).join(' e ')}, só para ver` : 'Opcional: mostre aqui a da Apple ou a do Google'}</small></span><span class="go">${linked() ? 'Ajustar' : 'Conectar'}</span></button></div>`;
function linkDialog(title, body) {
  onSubmit = onDelete = null;
  $('#dlg').innerHTML = `<h2 id="dlgT">${title}</h2>${body}`;
  if (!$('#dlg').open) $('#dlg').showModal();
  $('#dlg').scrollTop = 0;
}
// Primeiro pergunta de onde é a agenda; dá para conectar as duas.
function linkMenu() {
  const row = (id, name, hint) => `<button class="row" data-act="linkPick" data-id="${id}"><span class="grow">${name}<small>${linked(id) ? linkAt(id) : hint}</small></span><span class="go">${linked(id) ? 'Ajustar' : 'Conectar'}</span></button>`;
  linkDialog('Qual é a sua agenda?', (auth ? `<div class="rows">${row('apple', 'Apple', 'Calendário do iPhone, pelo iCloud')}${row('google', 'Google', 'Google Agenda')}</div>` : '<p>Entre na sua conta do Apolo para conectar uma agenda.</p>') +
    '<p class="mute log">Os compromissos aparecem aqui só para ver. Os que você cria no Apolo não vão para lá.</p><button class="btn del full" data-act="close">Fechar</button>');
}
function linkPick(id) {
  const back = '<button class="btn del full" data-act="link">Voltar</button>';
  linkDialog(id === 'apple' ? 'Agenda da Apple' : 'Agenda do Google', linked(id)
    ? `<p>${linkAt(id)}.</p><button class="btn full" data-act="linkNow" data-id="${id}">Atualizar agora</button><button class="btn sec full" data-act="linkOff" data-id="${id}">Desconectar deste aparelho</button>${back}`
    : id === 'apple' ? `<p>Mostra os calendários que estão no seu iCloud. A senha de app fica guardada no Supabase, não neste aparelho.</p><button class="btn full" data-act="linkNow" data-id="apple">Conectar</button>${back}`
    : `<p>No computador, abra o Google Agenda e vá em Configurações. Escolha sua agenda na lista da esquerda e copie o "Endereço secreto no formato iCal".</p>
      <label class="log">Endereço secreto<input id="gLink" type="url" inputmode="url" placeholder="https://calendar.google.com/…" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <p class="mute">Quem tem esse endereço consegue ver sua agenda. Ele fica guardado só neste aparelho.</p><button class="btn full" data-act="linkNow" data-id="google">Conectar</button>${back}`);
}
async function linkNow(id, el) {
  const url = $('#gLink')?.value.trim();
  if (url !== undefined && !GOOGLE.test(url)) return alert('Este não é o endereço secreto do Google. Ele começa com https://calendar.google.com/calendar/ical/ e termina com basic.ics');
  const label = el.textContent; el.disabled = true; el.textContent = 'Buscando…';
  await pullLink(id, true, url);
  el.disabled = false; el.textContent = label;
}
function linkOff(id) {
  saveLink({ ...link, [id]: undefined });
  $('#dlg').close(); render(); toast('Agenda desconectada');
}
