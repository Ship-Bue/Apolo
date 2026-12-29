'use strict';
// Login e sincronização. O aparelho guarda tudo; a nuvem recebe cada item separadamente.
const AUTH = 'organizador-auth', LOCAL_ONLY = 'organizador-sem-conta';
const cloud = !!(CLOUD.url && CLOUD.key);
const readAuth = () => { try { return JSON.parse(localStorage.getItem(AUTH)); } catch { return null; } };
let auth = readAuth(), authMode = 'login', recovery = null, status = '', running = null, again = false, timer;
const setAuth = a => { auth = a; a ? localStorage.setItem(AUTH, JSON.stringify(a)) : localStorage.removeItem(AUTH); };
const needLogin = () => cloud && (!!recovery || (!auth && !localStorage.getItem(LOCAL_ONLY)));

const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);

function flat(d) {
  const m = {};
  for (const k of ['tasks', 'expenses', 'workouts']) for (const x of d[k]) m[`${k}|${x.id}`] = x;
  for (const s of d.sessions) m[`sessions|${s.date}|${s.workoutId}`] = s;
  if (d.budget) m['settings|budget'] = { cents: d.budget };
  for (const r of d.rules) m[`settings|${r.id}`] = r;
  for (const c of d.cats) m[`settings|${c.id}`] = c;
  for (const e of d.events) m[`settings|${e.id}`] = e;
  return m;
}
function unflat(m) {
  const d = empty();
  for (const k of Object.keys(m).sort()) {
    const kind = k.slice(0, k.indexOf('|'));
    if (kind === 'settings') { if (k === 'settings|budget') d.budget = m[k].cents; else (k.startsWith('settings|c-') ? d.cats : k.startsWith('settings|e-') ? d.events : d.rules).push(m[k]); } else d[kind].push(m[k]);
  }
  return clean(d);
}
// Item vindo da nuvem no formato do app, ou null se for inválido.
function cleanItem(kind, data) {
  try {
    if (kind === 'settings' && data.title) return cleanEvent(data);
    if (kind === 'settings' && data.match) return clean({ ...empty(), rules: [data] }).rules[0] || null;
    if (kind === 'settings' && data.name) return clean({ ...empty(), cats: [data] }).cats[0] || null;
    if (kind === 'settings') return Number.isSafeInteger(data.cents) && data.cents > 0 ? { cents: data.cents } : null;
    return clean({ ...empty(), [kind]: [data] })[kind][0];
  } catch { return null; }
}
// Junta alterações dos dois lados a partir da última versão em comum.
function merge3(base, loc, rem) {
  if (!loc) return base && canon(rem) === canon(base) ? null : rem; // editado lá e excluído aqui: a edição fica
  if (!rem) return canon(loc) === canon(base) ? null : loc;
  const out = { ...rem };
  // Sem o campo 'loads', o item veio de um aparelho com a versão antiga do app: mantém as cargas daqui.
  if (loc.loads) out.loads = rem.loads ? mergeLoads(base?.loads || {}, loc.loads, rem.loads) : loc.loads;
  for (const k of Object.keys(loc)) {
    if (k === 'loads') continue;
    if (canon(loc[k]) === canon(base?.[k])) continue;
    // Mesmos exercícios nos três lados: junta um a um, para a carga de um não desfazer a do outro.
    if (k === 'exercises') out[k] = mergeExercises(base?.[k] || [], loc[k], rem[k]);
    else if (k === 'done' || k === 'checked') {
      const old = base?.[k] || [];
      out[k] = [...new Set([...rem[k].filter(x => loc[k].includes(x) || !old.includes(x)), ...loc[k].filter(x => !old.includes(x))])].sort();
    } else out[k] = !base && k === 'finished' ? loc[k] || rem[k] : loc[k];
  }
  // Repetição semanal sem os dias veio de uma versão antiga do app: mantém os daqui.
  if (out.repeat === 'weekly' && !rem.days && loc.days) out.days = loc.days;
  if (out.repeat && out.repeat !== 'weekly') delete out.days;
  // Carga só vale para exercício feito.
  if (out.loads && !out.finished) out.loads = Object.fromEntries(Object.entries(out.loads).filter(([x]) => out.checked.includes(x)));
  // Tarefa única concluída num aparelho e mudada de dia no outro: a conclusão vai para o novo dia.
  if (base?.done && base.repeat === 'none' && out.repeat === 'none' && !base.done.length && out.done.length && !out.done.includes(out.date)) out.done = [out.date];
  return out;
}
function mergeExercises(base, loc, rem) {
  const by = (l, x) => l.find(y => y.id === x.id);
  return [...rem.map(x => merge3(by(base, x), by(loc, x), x)), ...loc.filter(x => !by(rem, x)).map(x => merge3(by(base, x), x, null))].filter(Boolean);
}
function mergeLoads(base, loc, rem) {
  const out = { ...rem };
  for (const k of new Set([...Object.keys(base), ...Object.keys(loc)])) {
    if (loc[k] === base[k]) continue;
    if (loc[k]) out[k] = loc[k]; else delete out[k];
  }
  return out;
}
function pending() {
  const now = flat(db), out = [];
  for (const k of new Set([...Object.keys(now), ...Object.keys(meta.shadow)])) {
    if (canon(now[k]) === canon(meta.shadow[k])) continue;
    const i = k.indexOf('|');
    out.push({ kind: k.slice(0, i), id: k.slice(i + 1), data: now[k] || {}, deleted: !now[k] });
  }
  return out;
}

async function api(path, { method = 'GET', body, token, headers, wait = 15000 } = {}) {
  let r;
  try {
    r = await fetch(CLOUD.url + path, { method, cache: 'no-store', signal: AbortSignal.timeout(wait), body: body && JSON.stringify(body),
      headers: { apikey: CLOUD.key, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...headers } });
  } catch (e) { throw Object.assign(new Error('Sem conexão com o servidor'), { offline: true, slow: e.name === 'TimeoutError' }); }
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch {}
  if (!r.ok) throw Object.assign(new Error(j?.msg || j?.message || `Erro ${r.status}`), { status: r.status, code: j?.error_code || j?.code });
  return j;
}
const keepSession = j => setAuth({ access: j.access_token, refresh: j.refresh_token, exp: Date.now() + j.expires_in * 1000, uid: j.user.id, email: j.user.email });
async function token() {
  if (auth.exp - Date.now() > 60000) return auth.access;
  try { keepSession(await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: auth.refresh } })); }
  catch (e) {
    if (e.status === 400 || e.status === 401 || e.status === 403) { setAuth(null); e.expired = true; }
    throw e;
  }
  return auth.access;
}

async function syncOnce(force) {
  auth = readAuth();
  if (!auth) return;
  // Depois de restaurar dados ilegíveis não há histórico: junta tudo de novo.
  if (!meta.uid) meta = { ...newMeta(), uid: auth.uid };
  const uid = auth.uid, t = await token();
  const same = () => auth?.uid === uid && meta.uid === uid;
  let rows = [], cursor = meta.cursor, page;
  do {
    page = await api(`/rest/v1/items?select=kind,id,data,deleted,rev&rev=gt.${cursor}&order=rev.asc&limit=500`, { token: t });
    rows.push(...page);
    if (page.length) cursor = page[page.length - 1].rev;
  } while (page.length === 500);
  if (!same()) return;
  // Não troca os dados embaixo de um formulário aberto.
  if (!force && $('#dlg').open) { again = true; return; }
  if (rows.length) {
    const now = flat(db), before = canon(now);
    for (const r of rows) {
      const k = `${r.kind}|${r.id}`, rem = r.deleted ? null : cleanItem(r.kind, r.data);
      if (!r.deleted && !rem) continue;
      const m = merge3(meta.shadow[k], now[k], rem);
      if (m) now[k] = m; else delete now[k];
      if (rem) meta.shadow[k] = rem; else delete meta.shadow[k];
    }
    meta.cursor = cursor;
    const changed = canon(now) !== before;
    if (changed) db = unflat(now);
    persist();
    if (changed) renderKeepingInput();
  }
  const out = pending();
  for (let i = 0; i < out.length; i += 200) {
    const part = JSON.parse(JSON.stringify(out.slice(i, i + 200)));
    await api('/rest/v1/items?on_conflict=user_id,kind,id', { method: 'POST', token: t, body: part, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
    if (!same()) return;
    for (const p of part) { const k = `${p.kind}|${p.id}`; if (p.deleted) delete meta.shadow[k]; else meta.shadow[k] = p.data; }
    persist();
  }
}
function sync(force) {
  if (!cloud || !auth || locked) return Promise.resolve();
  if (running) { again = true; return running; }
  clearTimeout(timer); again = false;
  setStatus('Sincronizando…');
  const job = () => syncOnce(force);
  running = (navigator.locks ? navigator.locks.request('organizador-sync', job) : job())
    .then(() => { const n = pending().length; setStatus(n ? `${n} alterações aguardando envio` : `Sincronizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`); })
    .catch(e => {
      if (e.status === 401 && auth) setAuth({ ...auth, exp: 0 });
      setStatus(e.expired ? 'Sua sessão expirou. Entre de novo.' : e.offline ? 'Sem internet. As alterações serão enviadas depois.' : `Não sincronizou: ${e.message}`);
      if (e.expired) { localStorage.removeItem(LOCAL_ONLY); if (!$('#dlg').open) render(); }
    })
    .finally(() => { running = null; if (again && !$('#dlg').open) syncSoon(); });
  return running;
}
const syncSoon = () => { if (!cloud || !auth) return; clearTimeout(timer); timer = setTimeout(() => sync(), 1500); };
function setStatus(s) { status = s; const el = $('#sync'); if (el) el.textContent = s; }

const ERR = { invalid_credentials: 'E-mail ou senha incorretos.', email_not_confirmed: 'Confirme seu e-mail pelo link que enviamos e tente de novo.', user_already_exists: 'Já existe uma conta com este e-mail.', email_exists: 'Já existe uma conta com este e-mail.',
  weak_password: 'Senha fraca. Use uma mais longa.', signup_disabled: 'A criação de contas está desativada.', over_email_send_rate_limit: 'Muitos e-mails enviados. Tente de novo mais tarde.', over_request_rate_limit: 'Muitas tentativas. Espere um pouco.', same_password: 'Escolha uma senha diferente da atual.', email_address_invalid: 'E-mail inválido.' };
const authText = e => ERR[e.code] || e.message;

function loginView() {
  const m = recovery ? 'nova' : authMode;
  const T = { login: ['Entrar', 'Entrar'], criar: ['Criar conta', 'Criar conta'], esqueci: ['Recuperar senha', 'Enviar link'], nova: ['Nova senha', 'Salvar senha'] }[m];
  return `<div class="login"><header class="hero art"><div class="bar"></div><h1 class="word">Apolo</h1><p class="sum">${esc(status && !auth ? status : 'Seus dados em todos os seus aparelhos.')}</p></header>
    <form data-form="auth"><h2>${T[0]}</h2>
    ${m === 'nova' ? '' : '<label>E-mail<input type="email" name="email" autocomplete="username" autocapitalize="none" required></label>'}
    ${m === 'esqueci' ? '' : `<label>Senha<input type="password" name="password" ${m === 'login' ? 'autocomplete="current-password"' : 'autocomplete="new-password" minlength="8"'} required></label>`}
    <p class="over" id="authErr" role="alert"></p><button class="btn full">${T[1]}</button></form>
    ${m === 'login' ? '<button class="btn sec full" data-act="authMode" data-id="criar">Criar conta</button><button class="btn del full" data-act="authMode" data-id="esqueci">Esqueci a senha</button><button class="btn del full" data-act="noAccount">Usar só neste aparelho</button>'
      : m === 'nova' ? '' : '<button class="btn sec full" data-act="authMode" data-id="login">Voltar para entrar</button>'}</div>`;
}
function enter(j) {
  if (meta.uid && meta.uid !== j.user.id) {
    if (!confirm('Este aparelho tem dados de outra conta' + (pending().length ? `, com ${pending().length} alterações que ainda não foram enviadas e serão PERDIDAS` : '') + '. Remover esses dados daqui e entrar com esta conta?')) return;
    db = empty(); meta = newMeta(); saveLink(null);
  }
  keepSession(j); localStorage.removeItem(LOCAL_ONLY);
  meta.uid = j.user.id; persist(); authMode = 'login'; status = ''; render(); sync();
}
async function authSubmit(f, el) {
  const btn = el.querySelector('.btn'), err = m => { const e = $('#authErr'); if (e) e.textContent = m; };
  if (locked) return err('Restaure um backup antes de entrar.');
  btn.disabled = true; err('');
  try {
    const email = (f.email || '').trim(), password = f.password;
    if (recovery) {
      await api('/auth/v1/user', { method: 'PUT', token: recovery, body: { password } });
      recovery = null; authMode = 'login'; status = ''; render(); toast('Senha alterada. Entre com a nova senha.');
    } else if (authMode === 'login') {
      enter(await api('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
    } else if (authMode === 'criar') {
      const j = await api('/auth/v1/signup', { method: 'POST', body: { email, password } });
      if (j.access_token) enter(j);
      else { authMode = 'login'; status = 'Abra o link que enviamos para o seu e-mail e depois entre aqui.'; render(); }
    } else {
      await api('/auth/v1/recover', { method: 'POST', body: { email } });
      authMode = 'login'; status = 'Se houver uma conta com este e-mail, o link chegará em alguns minutos.'; render();
    }
  } catch (e) { err(authText(e)); }
  finally { btn.disabled = false; }
}
async function logout() {
  if (locked) return alert('Os dados deste aparelho não puderam ser lidos. Exporte um backup e restaure um válido antes de sair.');
  if (!confirm('Sair da conta? Os dados saem deste aparelho e continuam guardados na sua conta.')) return;
  if (running) await running;
  await sync(true);
  const n = pending().length;
  if (n && !confirm(`${n} alterações ainda não foram enviadas e serão PERDIDAS. Sair mesmo assim?`)) return;
  const t = auth?.access;
  setAuth(null); saveLink(null); db = empty(); meta = newMeta(); status = ''; persist();
  $('#dlg').close(); render();
  if (t) api('/auth/v1/logout?scope=local', { method: 'POST', token: t }).catch(() => {});
}
const accountBox = () => !cloud ? '' : auth
  ? `<div class="account"><b>${esc(auth.email)}</b><p class="mute" id="sync">${esc(status)}</p><button class="btn sec full" data-act="syncNow">Sincronizar agora</button><button class="btn del full" data-act="logout">Sair da conta</button></div>`
  : '<div class="account"><p>Entre para usar os mesmos dados em todos os aparelhos.</p><button class="btn full" data-act="showLogin">Entrar ou criar conta</button></div>';

function startSync() {
  // Volta dos links de e-mail do Supabase (confirmação e troca de senha).
  const h = new URLSearchParams(location.hash.slice(1));
  if (cloud && (h.has('access_token') || h.has('error'))) {
    history.replaceState(null, '', location.pathname);
    if (h.get('type') === 'recovery') recovery = h.get('access_token');
    else status = h.has('error') ? 'O link expirou ou já foi usado. Peça outro.' : 'E-mail confirmado. Agora é só entrar.';
    render();
  }
  if (!cloud) return;
  sync();
  addEventListener('online', () => sync());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  $('#dlg').addEventListener('close', () => { if (again) syncSoon(); });
  setInterval(() => { if (!document.hidden) sync(); }, 60000);
}
