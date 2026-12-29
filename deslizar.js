'use strict';
// Deslizar para os lados troca de aba. A tela vizinha acompanha o dedo e, ao soltar, termina de entrar ou volta.
let pager = null, landing = false, slideEnd = -1e4;
const TABS = [...document.querySelectorAll('#tabs button')].map(b => b.dataset.id);
const moveTo = x => {
  $('#view').style.setProperty('--dx', `${x}px`);
  $('.peek')?.style.setProperty('--dx', `${x + Math.sign(pager.way) * pager.w}px`);
  $('#tabs').style.setProperty('--at', pager.at - x / pager.w);
};
function peek(way) {
  $('.peek')?.remove(); pager.way = way;
  const id = TABS[pager.at + way];
  if (!id) return;
  const p = document.createElement('div');
  p.className = 'peek'; p.inert = true; p.ariaHidden = 'true'; p.innerHTML = views[id]();
  p.querySelectorAll('.also,.alsoGap').forEach(x => x.remove());
  $('#view').after(p);
  fitTitle(p.querySelector('.word'));
  const line = p.querySelector('.rise');
  if (line) line.firstElementChild.style.transform = `scaleX(${line.dataset.p})`;
}
function clearPager() {
  $('.peek')?.remove(); $('#view').classList.remove('slide', 'land'); $('#view').style.removeProperty('--dx');
  $('#tabs').classList.remove('drag'); $('#tabs').style.setProperty('--at', tabAt(tab));
  pager = null; landing = false;
}
document.addEventListener('touchstart', e => {
  if (landing) return;
  if (pager?.on) clearPager();
  pager = null;
  const t = e.touches[0], alone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (e.touches.length > 1 || $('#dlg').open || needLogin() || innerWidth >= 960 || alsoOpen || !e.target.closest?.('#view')) return;
  // No navegador, a beirada da tela é do gesto de voltar. Com texto escrito, trocar de aba o perderia.
  if ((!alone && (t.clientX < 20 || t.clientX > innerWidth - 20)) || e.target.closest('input:not([type=checkbox])') || $('#view .quick input')?.value) return;
  pager = { x: t.clientX, y: t.clientY, last: t.clientX, when: e.timeStamp, speed: 0, w: innerWidth, at: tabAt(tab), tab, way: 0, on: false, setup };
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!pager || landing) return;
  const t = e.touches[0], dx = t.clientX - pager.x;
  if (e.touches.length > 1 || tab !== pager.tab) { clearPager(); return; }
  if (!pager.on) {
    const dy = Math.abs(t.clientY - pager.y);
    if (Math.max(Math.abs(dx), dy) < 10) return;
    if (Math.abs(dx) < dy * 1.5) { pager = null; return; }
    pager.on = true; $('#view').classList.remove('enter', 'ahead', 'back'); $('#view').classList.add('slide'); $('#tabs').classList.add('drag');
  }
  const ms = e.timeStamp - pager.when;
  if (ms > 0) { pager.speed = (t.clientX - pager.last) / ms; pager.last = t.clientX; pager.when = e.timeStamp; }
  // Na tela de filtros não há vizinha: deslizar para a direita só volta aos gastos.
  const way = dx < 0 ? 1 : -1;
  if (way !== pager.way) { if (pager.setup) pager.way = way; else peek(way); }
  moveTo($('.peek') ? dx : dx * .2); // sem vizinha, resiste
}, { passive: true });
const release = e => {
  const p = pager;
  if (!p || landing) return;
  if (!p.on) { pager = null; return; }
  slideEnd = performance.now();
  const dx = e.changedTouches[0].clientX - p.x, speed = e.timeStamp - p.when > 80 ? 0 : p.speed;
  const go = e.type === 'touchend' && tab === p.tab && Math.sign(dx) === -p.way && (Math.abs(speed) > .35 ? Math.abs(dx) > 24 && Math.sign(speed) === Math.sign(dx) : Math.abs(dx) > p.w * .35);
  if (p.setup) { clearPager(); if (go && dx > 0) openSetup(false); return; }
  const to = go && $('.peek') ? TABS[p.at + p.way] : '', left = to ? p.w - Math.abs(dx) : Math.abs(dx);
  const ms = calm() ? 0 : Math.round(Math.min(280, Math.max(120, to && Math.abs(speed) > .35 ? left / Math.abs(speed) : 240)));
  landing = true;
  $('#view').style.setProperty('--st', `${ms}ms`); $('.peek')?.style.setProperty('--st', `${ms}ms`);
  $('#view').classList.add('land'); $('#tabs').classList.remove('drag');
  $('.peek')?.getBoundingClientRect();
  moveTo(to ? -p.way * p.w : 0);
  setTimeout(() => {
    if (to && tab === p.tab && !$('#dlg').open && !needLogin()) { alsoOpen = setup = false; tab = to; render(); scrollTo(0, 0); }
    clearPager();
  }, ms);
};
document.addEventListener('touchend', release, { passive: true });
document.addEventListener('touchcancel', release, { passive: true });
// O fim do gesto não pode valer como toque no botão que estava embaixo do dedo.
document.addEventListener('click', e => { if (performance.now() - slideEnd < 350 && e.target.closest('#view')) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

startApp();
