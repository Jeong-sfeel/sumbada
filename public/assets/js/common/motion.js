// 움직임·인터랙션 (참고 사이트 방식): 스크롤 등장, 숫자 올라가기, 현재 구역 메뉴 표시, 떠 있는 버튼, 모바일 메뉴.
// 모두 '있으면 좋은' 기능이라 실패해도 화면은 그대로 보입니다. 움직임 줄이기 설정이면 끕니다.
import { $, $$ } from './dom.js';
import { anchorId } from '../site/render.js';

const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const hasIO = () => 'IntersectionObserver' in window;

export function initMobileNav(root = document) {
  const toggle = $('.menu-toggle', root);
  const nav = $('#site-nav', root);
  if (!toggle || !nav) return;
  const close = () => { nav.classList.remove('is-open'); toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-label', '메뉴 열기'); };
  toggle.addEventListener('click', () => {
    const open = !nav.classList.contains('is-open');
    nav.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
  });
  nav.addEventListener('click', (ev) => { if (ev.target.closest('a')) close(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') close(); });
}

export function initReveal(root = document) {
  if (!hasIO() || reduce()) return;
  try {
    const groups = ['.section-head', '.about-card', '.step', '.tracks', '.highlight', '.marquee', '.voice', '.notice-list', '.faq', '.contact-inner > *'];
    const items = [];
    for (const sel of groups) {
      $$(`main ${sel}`, root).forEach((el, i) => {
        if (el.closest('.hero')) return;
        el.classList.add('rv');
        if (/about-card|step|voice/.test(sel)) el.style.setProperty('--rv-delay', `${(i % 4) * 0.08}s`);
        items.push(el);
      });
    }
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
    }, { rootMargin: '0px 0px -6% 0px' });
    items.forEach((el) => io.observe(el));
    items.forEach((el) => { if (el.getBoundingClientRect().bottom < 0) el.classList.add('is-in'); });
    document.documentElement.classList.add('rv-on');
  } catch {
    document.documentElement.classList.remove('rv-on');
  }
}

export function initCountUp(root = document) {
  const els = $$('[data-count]', root);
  if (!els.length || !hasIO() || reduce()) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const el = en.target;
      const to = parseInt(el.getAttribute('data-count'), 10);
      if (!(to > 0)) continue;
      let t0 = null;
      const step = (ts) => {
        if (t0 === null) t0 = ts;
        const p = Math.min(1, (ts - t0) / 1100);
        el.textContent = String(Math.round(to * (1 - (1 - p) ** 3)));
        if (p < 1) requestAnimationFrame(step); else el.textContent = String(to);
      };
      el.textContent = '0';
      requestAnimationFrame(step);
    }
  }, { threshold: 0.6 });
  els.forEach((el) => io.observe(el));
}

export function initNavActive(root = document) {
  const links = $$('#site-nav a[href^="#"]', root);
  if (!links.length) return;
  const targets = links.map((a) => { const id = anchorId(a.getAttribute('href')); return id ? document.getElementById(id) : null; });
  let ticking = false;
  const mark = () => {
    ticking = false;
    const line = Math.min(window.innerHeight * 0.35, 260);
    let active = -1;
    targets.forEach((sec, i) => {
      if (!sec) return;
      const r = sec.getBoundingClientRect();
      if (r.top <= line && r.bottom > line) active = i;
    });
    links.forEach((a, i) => a.classList.toggle('is-active', i === active));
  };
  window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(mark); } }, { passive: true });
  mark();
}

/** 떠 있는 버튼: 첫 화면을 지나면 보이고, 문의 구역이 보이는 동안은 숨깁니다. */
export function initFloatCta(root = document) {
  const cta = $('[data-float-cta]', root);
  const hero = $('.hero', root);
  const contact = $('[data-contact-form]', root)?.closest('section');
  if (!cta) return;
  if (!hasIO() || !hero) { cta.classList.add('is-on'); cta.setAttribute('aria-hidden', 'false'); return; }
  let heroIn = true;
  let contactIn = false;
  const update = () => {
    const on = !heroIn && !contactIn;
    cta.classList.toggle('is-on', on);
    cta.setAttribute('aria-hidden', on ? 'false' : 'true');
  };
  new IntersectionObserver((es) => { es.forEach((x) => { heroIn = x.isIntersecting; }); update(); }, { rootMargin: '-80px 0px 0px 0px' }).observe(hero);
  if (contact) new IntersectionObserver((es) => { es.forEach((x) => { contactIn = x.isIntersecting; }); update(); }).observe(contact);
  update();
}

export function initAll(root = document) {
  initMobileNav(root);
  initReveal(root);
  initCountUp(root);
  initNavActive(root);
  initFloatCta(root);
}
