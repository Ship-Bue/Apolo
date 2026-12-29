// Função do Supabase: lê os compromissos da agenda da Apple ou do Google, só para mostrar. Não cria, muda nem apaga nada.
// Segredos no painel do Supabase, nunca neste arquivo (os do iCloud só para quem usa a agenda da Apple):
//   APOLO_EMAIL     e-mail da conta do Apolo que pode ver a agenda
//   ICLOUD_EMAIL    e-mail da conta Apple
//   ICLOUD_SENHA    senha de app criada em account.apple.com
import ICAL from 'npm:ical.js@2.2.1';

const HEAD = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};
const send = (status, body) => new Response(JSON.stringify(body), { status, headers: HEAD });
const oops = (status, message) => Object.assign(new Error(message), { status });

// O XML do iCloud é simples: basta achar as etiquetas, com ou sem prefixo.
const unesc = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(#x[\da-f]+|#\d+|\w+);/gi, (all, cdata, e) => {
  if (e === undefined) return cdata;
  if (e[0] === '#') return String.fromCodePoint(Math.min(0x10ffff, e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)));
  return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()] ?? all;
});
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'gi'))].map(m => m[1]);
const has = (xml, name) => new RegExp(`<(?:[\\w-]+:)?${name}[\\s/>]`, 'i').test(xml);

async function dav(url, method, depth, body) {
  // A senha só pode ir para a Apple.
  const u = new URL(url);
  if (u.protocol !== 'https:' || !/(^|\.)icloud\.com$/.test(u.hostname)) throw oops(502, 'O iCloud respondeu de um jeito inesperado');
  const login = new TextEncoder().encode(`${Deno.env.get('ICLOUD_EMAIL')}:${Deno.env.get('ICLOUD_SENHA')}`);
  const r = await fetch(url, { method, body: `<?xml version="1.0" encoding="utf-8"?>${body}`, signal: AbortSignal.timeout(12000),
    headers: { Authorization: `Basic ${btoa(String.fromCharCode(...login))}`, Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' } }).catch(() => null);
  if (!r) throw oops(503, 'O iCloud não respondeu');
  if (r.status === 401 || r.status === 403) throw oops(502, 'O iCloud recusou a senha de app');
  if (!r.ok) { console.error('iCloud', method, r.status); throw oops(502, 'O iCloud não conseguiu responder'); }
  return r.text();
}
const D = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"';
async function calendars() {
  const find = async (url, prop) => {
    const href = tags(tags(await dav(url, 'PROPFIND', '0', `<d:propfind ${D}><d:prop><${prop}/></d:prop></d:propfind>`), prop.slice(2))[0] || '', 'href')[0];
    if (!href) throw oops(502, 'Não encontrei calendários no iCloud');
    return new URL(unesc(href).trim(), url).href;
  };
  const home = await find(await find('https://caldav.icloud.com/', 'd:current-user-principal'), 'c:calendar-home-set');
  const xml = await dav(home, 'PROPFIND', '1', `<d:propfind ${D}><d:prop><d:resourcetype/><d:displayname/><c:supported-calendar-component-set/></d:prop></d:propfind>`);
  return tags(xml, 'response').filter(r => has(tags(r, 'resourcetype')[0] || '', 'calendar') && /name=["']VEVENT["']/i.test(r))
    .map(r => ({ url: new URL(unesc(tags(r, 'href')[0]).trim(), home).href, name: unesc(tags(r, 'displayname')[0] || '').trim() })).slice(0, 30);
}

// O Google entrega a agenda inteira num arquivo, pelo endereço secreto que a pessoa copiou.
async function google(url) {
  if (typeof url !== 'string' || !/^https:\/\/calendar\.google\.com\/calendar\/ical\/[^/\s]+\/(private-[^/\s]+|public)\/basic\.ics$/.test(url)) throw oops(400, 'Endereço do Google inválido');
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!r) throw oops(503, 'O Google não respondeu');
  if (!r.ok) throw oops(502, r.status === 404 || r.status === 403 ? 'O Google não reconheceu este endereço. Copie o endereço secreto de novo.' : 'O Google não conseguiu responder');
  const text = await r.text();
  if (text.length > 1e7) throw oops(502, 'Esta agenda do Google é grande demais');
  if (!text.includes('BEGIN:VCALENDAR')) throw oops(502, 'O Google respondeu de um jeito inesperado');
  return text;
}

const DAY = 864e5, shift = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
// Um arquivo .ics vira a lista de vezes em que o compromisso acontece entre as duas datas.
export function occurrences(ics, from, to, zone, name, skipped = () => {}) {
  // Cada compromisso é lido sozinho: um estragado não derruba os outros, e os antigos sem repetição nem são lidos.
  const EVENT = /^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT\r?\n?/gm, root = new ICAL.Component(ICAL.parse(ics.replace(EVENT, ''))), out = [];
  const near = shift(from, -2).replace(/-/g, ''), far = shift(to, 2).replace(/-/g, '');
  for (const [text] of ics.matchAll(EVENT)) {
    const date = k => new RegExp(`^${k}[;:](?:[^\\r\\n]*:)?(\\d{8})`, 'm').exec(text)?.[1], start = date('DTSTART'), end = date('DTEND') || start;
    if (start && !/^(RRULE|RDATE|RECURRENCE-ID|DURATION)[;:]/m.test(text) && (end < near || start > far)) continue;
    try { root.addSubcomponent(new ICAL.Component(ICAL.parse(`BEGIN:VCALENDAR\r\n${text.trimEnd()}\r\nEND:VCALENDAR`)).getFirstSubcomponent('vevent')); } catch { skipped(); }
  }
  name ??= String(root.getFirstPropertyValue('x-wr-calname') || '');
  for (const z of root.getAllSubcomponents('vtimezone')) { const t = new ICAL.Timezone(z); if (!ICAL.TimezoneService.has(t.tzid)) ICAL.TimezoneService.register(t); }
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' });
  // Horário sem fuso vale como está escrito.
  const at = t => t.isDate ? [t.toString().slice(0, 10), ''] : t.zone === ICAL.Timezone.localTimezone ? [t.toString().slice(0, 10), t.toString().slice(11, 16)] : local.format(t.toJSDate()).split(' ');
  const add = (item, start, end) => {
    if (String(item.component.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') return;
    const [inicio, hora] = at(start); let [fim, ate] = at(end || start);
    // O fim de um dia inteiro, ou à meia-noite, é o dia seguinte.
    if (fim > inicio && (!ate || ate === '00:00')) fim = shift(fim, -1);
    if (fim < from || inicio > to) return;
    out.push({ titulo: String(item.summary || 'Sem título').slice(0, 200), inicio, hora, fim, ate: hora && ate !== hora ? ate : '', local: String(item.location || '').slice(0, 200), calendario: name });
  };
  const all = root.getAllSubcomponents('vevent').map(c => new ICAL.Event(c)), main = all.filter(e => !e.isRecurrenceException());
  const changed = Map.groupBy(all.filter(e => e.isRecurrenceException()), e => e.uid), known = new Set(main.map(e => e.uid));
  // Convite para uma só das repetições vem sem o compromisso principal.
  for (const e of [...main, ...[...changed].filter(([id]) => !known.has(id)).flatMap(([, l]) => l)]) {
    try {
      if (!e.isRecurring()) { add(e, e.startDate, e.endDate); continue; }
      for (const x of changed.get(e.uid) || []) e.relateException(x);
      const it = e.iterator(), stop = shift(to, 1); let next, n = 0;
      while ((next = it.next()) && n++ < 20000 && next.toString().slice(0, 10) <= stop) {
        const o = e.getOccurrenceDetails(next); add(o.item, o.startDate, o.endDate);
      }
    } catch { skipped(); }
  }
  return out;
}

async function handle(req) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: HEAD });
  if (req.method !== 'POST') return send(405, { message: 'Método não aceito' });
  try {
    const login = req.headers.get('Authorization') || '';
    if (!login.startsWith('Bearer ')) throw oops(401, 'Entre na sua conta');
    const who = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, { headers: { Authorization: login, apikey: req.headers.get('apikey') || Deno.env.get('SUPABASE_ANON_KEY') || '' } }).catch(() => null);
    if (!who) throw oops(503, 'Não foi possível conferir o login');
    if (!who.ok) throw oops(401, 'Entre na sua conta');
    if (!Deno.env.get('APOLO_EMAIL')) throw oops(503, 'Falta o segredo APOLO_EMAIL no Supabase');
    // A agenda é de uma pessoa só, mesmo que um dia existam outras contas.
    if (String((await who.json()).email).toLowerCase() !== Deno.env.get('APOLO_EMAIL').trim().toLowerCase()) throw oops(403, 'Esta conta não pode ver a agenda');
    const body = await req.json().catch(() => null), day = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
    if (!day(body?.hoje)) throw oops(400, 'Data inválida');
    let zone = 'America/Sao_Paulo';
    try { new Intl.DateTimeFormat('pt-BR', { timeZone: body.fuso }); zone = body.fuso || zone; } catch {}
    const from = shift(body.hoje, -90), to = shift(body.hoje, 366), utc = d => d.replace(/-/g, '') + 'T000000Z';
    let bad = 0;
    const read = (ics, name) => { try { return occurrences(ics, from, to, zone, name, () => bad++); } catch { bad++; return []; } };
    if (body.tipo !== 'google') for (const k of ['ICLOUD_EMAIL', 'ICLOUD_SENHA']) if (!Deno.env.get(k)) throw oops(503, `Falta o segredo ${k} no Supabase`);
    const lists = body.tipo === 'google' ? [read(await google(body.link))] : await Promise.all((await calendars()).map(async c => {
      const xml = await dav(c.url, 'REPORT', '1', `<c:calendar-query ${D}><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${utc(shift(from, -1))}" end="${utc(shift(to, 1))}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`);
      return tags(xml, 'calendar-data').flatMap(x => read(unesc(x), c.name));
    }));
    if (bad) console.error('compromissos que não pude ler:', bad);
    return send(200, { eventos: lists.flat().sort((a, b) => (a.inicio + a.hora).localeCompare(b.inicio + b.hora)).slice(0, 3000) });
  } catch (e) {
    if (!e.status) console.error('erro', e.name);
    return send(e.status || 500, { message: e.status ? e.message : 'Algo deu errado ao ler a agenda' });
  }
}
Deno.serve(handle);
