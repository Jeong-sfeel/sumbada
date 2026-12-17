// 홈페이지 렌더러 — CMS 문서를 HTML 문자열로 바꿉니다.
// DOM 에 의존하지 않는 순수 함수라서 서버(첫 화면 미리 그리기·테스트)와 브라우저(미리보기)가 같이 씁니다.
// 모든 텍스트는 escapeHtml / inlineMarkup, 모든 주소는 safeUrl 을 거칩니다.
import { escapeHtml as e, inlineMarkup as rich, safeUrl } from '../../../shared/escape.js';
import { pricingLines } from '../../../shared/pricing-text.js';

const url = (u) => e(safeUrl(u));
const lines = (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const pad2 = (n) => String(n).padStart(2, '0');
const isExternal = (u) => /^https?:\/\//i.test(String(u || ''));
const LOGO_FALLBACK = '/assets/brand/logo-128.png';

function linkAttrs(href, newTab) {
  return `href="${url(href)}"${newTab || isExternal(href) ? ' target="_blank" rel="noopener noreferrer"' : ''}`;
}

function sectionHead(d, { center = false } = {}) {
  return `<div class="section-head${center ? ' center' : ''}">
      ${d.kicker ? `<p class="kicker">${e(d.kicker)}</p>` : ''}
      <h2>${rich(d.title)}</h2>
      ${d.desc || d.lead ? `<p class="section-desc">${rich(d.desc || d.lead)}</p>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- 섹션들

function topbar(s) {
  const d = s.data;
  if (!d.text) return '';
  return `<div class="topbar" data-section="${e(s.id)}"><div class="container"><span>${e(d.text)}</span>${d.linkLabel ? `<a ${linkAttrs(d.linkHref)}>${e(d.linkLabel)} →</a>` : ''}</div></div>`;
}

function hero(s, ctx) {
  const d = s.data;
  const facts = (d.facts || []).filter((f) => f.value || f.label);
  const panel = d.image
    ? `<div class="hero-image"><img src="${url(d.image)}" alt="" loading="eager"></div>`
    : `<div class="hero-panel" aria-label="썸바다 한눈에 보기">
        <img class="hero-panel-mark" src="${url(ctx.logo || LOGO_FALLBACK)}" alt="" aria-hidden="true">
        <div class="bada-line"><img src="${url(ctx.logo || LOGO_FALLBACK)}" alt=""><div><b>AI 주선자 바다</b><span><span class="dot-bada"></span> 오늘도 잘 맞는 한 명을 찾는 중</span></div></div>
        ${(d.panelGroups || []).map((g, i) => `<div class="chip-group">
          <p class="chip-group-title"><span class="cat-badge${i % 2 ? ' cat-badge-dark' : ''}">${e(g.title)}</span></p>
          <ul class="chips">${lines(g.chips).map((c) => `<li class="chip ${i % 2 ? 'chip-gray' : 'chip-accent'}">${e(c)}</li>`).join('')}</ul>
        </div>`).join('')}
      </div>`;
  return `<section class="hero" id="${e(s.id)}" aria-labelledby="${e(s.id)}-title">
    <div class="hero-motion" aria-hidden="true"><span class="hero-blob b1"></span><span class="hero-blob b2"></span><span class="hero-blob b3"></span></div>
    <div class="hero-grid" aria-hidden="true"></div>
    <div class="container hero-inner">
      <div class="hero-copy">
        ${d.eyebrow ? `<p class="eyebrow"><span class="dot"></span>${e(d.eyebrow)}</p>` : ''}
        <h1 id="${e(s.id)}-title">${rich(d.title)}</h1>
        ${d.lead ? `<p class="lead">${rich(d.lead)}</p>` : ''}
        <div class="hero-actions">
          ${d.primaryLabel ? `<a class="btn btn-primary" ${linkAttrs(d.primaryHref)}>${e(d.primaryLabel)} <span aria-hidden="true">→</span></a>` : ''}
          ${d.secondaryLabel ? `<a class="btn btn-ghost" ${linkAttrs(d.secondaryHref)}>${e(d.secondaryLabel)}</a>` : ''}
        </div>
        ${facts.length ? `<ul class="hero-facts">${facts.map((f) => `<li><strong>${e(f.value)}</strong><span>${e(f.label)}</span></li>`).join('')}</ul>` : ''}
      </div>
      ${panel}
    </div>
  </section>`;
}

// 비교표: 진짜 <table> 입니다. 이름이 빈 비교 칸은 머리와 몸통에서 함께 빼고, 항목 이름이 빈 줄은 건너뜁니다.
// 비교 칸이 하나도 없거나 줄이 하나도 없으면 표 없이 제목과 안내만 그립니다.
// role 속성은 좁은 화면에서 CSS 로 표를 카드 모양으로 바꿔도 화면 읽기 프로그램이 표로 읽도록 명시한 것입니다.
function compare(s, ctx = {}) {
  const d = s.data;
  const t = (v) => String(v ?? '').trim();
  const ours = t(d.colOurs) || t(ctx.siteName) || '썸바다';
  const cols = [['b', t(d.colB)], ['c', t(d.colC)], ['d', t(d.colD)]].filter(([, name]) => name);
  const rows = (Array.isArray(d.rows) ? d.rows : []).filter((r) => t(r?.label));
  const caption = String(d.title || '').replace(/\*/g, '').replace(/\s*\r?\n\s*/g, ' ').trim();
  const table = cols.length && rows.length
    ? `<div class="compare-wrap"><table class="compare" role="table">
          <caption class="sr-only">${e(caption)}</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">항목</th><th scope="col" role="columnheader" class="compare-ours">${e(ours)}</th>${cols.map(([, name]) => `<th scope="col" role="columnheader">${e(name)}</th>`).join('')}</tr></thead>
          <tbody role="rowgroup">${rows.map((r) => `<tr role="row"><th scope="row" role="rowheader">${e(r.label)}</th><td role="cell" class="compare-ours" data-label="${e(ours)}">${e(r.ours)}</td>${cols.map(([k, name]) => `<td role="cell" data-label="${e(name)}">${e(r[k])}</td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>`
    : '';
  return `<section class="section section-tint" id="${e(s.id)}">
    <div class="container">
      ${sectionHead(d)}
      ${table}
      ${d.note ? `<p class="compare-note">${e(d.note)}</p>` : ''}
    </div>
  </section>`;
}

function about(s) {
  const d = s.data;
  return `<section class="section section-dark" id="${e(s.id)}">
    <div class="container">
      <div class="section-head">${d.kicker ? `<p class="kicker">${e(d.kicker)}</p>` : ''}<h2>${rich(d.title)}</h2>${d.lead ? `<p class="about-lead">${rich(d.lead)}</p>` : ''}</div>
      <div class="about-cards">${(d.cards || []).map((c, i) => `<article class="about-card">
        <span class="about-no" aria-hidden="true">${pad2(i + 1)}</span>
        <h3>${e(c.title)}</h3>
        <ul>${lines(c.items).map((x) => `<li>${e(x)}</li>`).join('')}</ul>
      </article>`).join('')}</div>
    </div>
  </section>`;
}

function steps(s) {
  const d = s.data;
  return `<section class="section" id="${e(s.id)}">
    <div class="container">
      ${sectionHead(d)}
      <ol class="steps">${(d.items || []).map((x, i) => `<li class="step"><span class="step-no">${i + 1}</span><h3>${e(x.title)}</h3><p>${rich(x.desc)}</p></li>`).join('')}</ol>
    </div>
  </section>`;
}

function trackCard(key, name, desc, tiles, dark, sid) {
  return `<article class="track track-${key}" data-track="${key}">
    <button class="track-head" type="button" aria-controls="${e(sid)}-${key}-list">
      <span class="cat-badge${dark ? ' cat-badge-dark' : ''}">${e(name)}</span>
      <span class="track-more">${tiles.length}개 보기 <span aria-hidden="true">→</span></span>
    </button>
    ${desc ? `<p class="track-desc">${e(desc)}</p>` : ''}
    <p class="track-hint">타일을 누르면 자세한 설명을 볼 수 있어요.</p>
    <ul class="track-list" id="${e(sid)}-${key}-list">${tiles.map((t, i) => `<li><button type="button" class="tile" data-tile="${key}:${i}" aria-haspopup="dialog">
      <span class="tile-no">${pad2(i + 1)}</span><b class="tile-title">${e(t.title)}</b>${t.sub ? `<span class="tile-sub">${e(t.sub)}</span>` : ''}
    </button></li>`).join('')}</ul>
  </article>`;
}

function tracks(s) {
  const d = s.data;
  return `<section class="section section-tint" id="${e(s.id)}">
    <div class="container">
      ${sectionHead(d)}
      <div class="tracks" data-tracks="${e(s.id)}">
        ${trackCard('a', d.aName, d.aDesc, d.aTiles || [], false, s.id)}
        ${trackCard('b', d.bName, d.bDesc, d.bTiles || [], true, s.id)}
      </div>
    </div>
  </section>`;
}

function highlight(s) {
  const d = s.data;
  return `<section class="section" id="${e(s.id)}">
    <div class="container">
      <aside class="highlight" aria-label="${e(String(d.title || '').replace(/\*/g, ''))}">
        ${d.number ? `<div class="hl-num" aria-hidden="true"><b data-count="${e(d.number)}">${e(d.number)}</b><span>${e(d.unit)}</span></div>` : ''}
        <div class="hl-body">${d.kicker ? `<p class="kicker">${e(d.kicker)}</p>` : ''}<h2>${rich(d.title)}</h2>${d.desc ? `<p>${rich(d.desc)}</p>` : ''}</div>
        ${(d.steps || []).length ? `<ol class="hl-steps">${d.steps.map((x, i) => `<li><span>${pad2(i + 1)}</span>${e(x.text)}</li>`).join('')}</ol>` : ''}
      </aside>
    </div>
  </section>`;
}

function marquee(s) {
  const d = s.data;
  const items = lines(d.items);
  const half = Math.ceil(items.length / 2);
  const row = (list, rev) => {
    if (!list.length) return '';
    const one = list.map((x) => `<li class="mq-item">${e(x)}</li>`).join('');
    const twice = list.map((x) => `<li class="mq-item" aria-hidden="true">${e(x)}</li>`).join('');
    return `<div class="mq-row${rev ? ' rev' : ''}"><ul class="mq-track list-reset">${one}${twice}</ul></div>`;
  };
  return `<section class="section" id="${e(s.id)}">
    <div class="container">${sectionHead(d, { center: true })}</div>
    <div class="marquee">${row(items.slice(0, half), false)}${row(items.slice(half), true)}</div>
  </section>`;
}

function voices(s) {
  const d = s.data;
  return `<section class="section section-tint" id="${e(s.id)}">
    <div class="container">
      ${sectionHead(d)}
      <div class="voices">${(d.items || []).map((v) => `<figure class="voice m-0">
        <span class="voice-q" aria-hidden="true">“</span>
        <p>${e(v.quote)}</p>
        <figcaption class="voice-who"><b>${e(v.name)}</b><span>${e(v.meta)}</span></figcaption>
      </figure>`).join('')}</div>
      ${d.note ? `<p class="voices-note">${e(d.note)}</p>` : ''}
    </div>
  </section>`;
}

function notice(s) {
  const d = s.data;
  return `<section class="section" id="${e(s.id)}">
    <div class="container">
      ${sectionHead(d)}
      <div class="notice-list" data-notice-count="${e(d.count || '3')}">
        ${Array.from({ length: Number(d.count) || 3 }, () => '<div class="notice-card skeleton" aria-hidden="true"></div>').join('')}
      </div>
      <div class="notice-more"><a class="btn btn-ghost" href="/board">${e(d.moreLabel || '전체 보기')} <span aria-hidden="true">→</span></a></div>
    </div>
  </section>`;
}

function faq(s) {
  const d = s.data;
  return `<section class="section section-tint" id="${e(s.id)}">
    <div class="container narrow">
      ${sectionHead(d)}
      <div class="faq-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <label class="sr-only" for="${e(s.id)}-q">자주 묻는 질문 검색</label>
        <input class="input" id="${e(s.id)}-q" type="search" data-faq-search placeholder="${e(d.searchPlaceholder || '검색')}" autocomplete="off">
      </div>
      <div class="faq" data-faq>${(d.items || []).map((x) => `<details><summary>${e(x.q)}</summary><p>${rich(x.a)}</p></details>`).join('')}</div>
      <p class="faq-empty" data-faq-empty hidden>찾는 질문이 없어요. 아래 문의하기로 물어봐 주세요.</p>
    </div>
  </section>`;
}

function contact(s, ctx) {
  const d = s.data;
  const id = e(s.id);
  return `<section class="section" id="${id}">
    <div class="container contact-inner">
      <div>
        ${sectionHead(d)}
        ${(d.points || []).length ? `<ul class="contact-points">${d.points.map((p) => `<li>${e(p.text)}</li>`).join('')}</ul>` : ''}
        <div class="bada-card"><img src="${url(ctx.logo || LOGO_FALLBACK)}" alt=""><div><b>운영자가 직접 확인해요</b><span>보내 주신 문의는 운영자가 확인한 뒤 연락드려요.</span></div></div>
      </div>
      <form class="form" data-contact-form novalidate>
        <div class="form-row"><label for="${id}-name">이름<span class="req">*</span></label><input id="${id}-name" name="name" type="text" maxlength="30" required autocomplete="name"></div>
        <div class="form-row"><label for="${id}-contact">연락처 (휴대폰 또는 이메일)<span class="req">*</span></label><input id="${id}-contact" name="contact" type="text" maxlength="60" required placeholder="010-0000-0000 또는 name@example.com"></div>
        <div class="form-row"><label for="${id}-msg">문의 내용<span class="req">*</span></label><textarea id="${id}-msg" name="message" rows="5" maxlength="1000" required placeholder="궁금한 점을 자유롭게 적어 주세요."></textarea></div>
        <label class="check mt-2 mb-5"><input type="checkbox" name="agree" required><span>${e(d.privacyNote || '개인정보 수집에 동의합니다.')}</span></label>
        <button class="btn btn-primary btn-block" type="submit">${e(d.submitLabel || '보내기')}</button>
        <div class="form-result" data-form-result role="status" aria-live="polite"></div>
      </form>
    </div>
  </section>`;
}

const RENDERERS = { topbar, hero, compare, about, steps, tracks, highlight, marquee, voices, notice, faq, contact };

export function renderSection(section, ctx = {}) {
  const fn = RENDERERS[section?.type];
  if (!fn || !section.data) return '';
  try {
    return fn(section, ctx);
  } catch {
    return ''; // 한 섹션이 잘못되어도 나머지 화면은 그립니다.
  }
}

// ---------------------------------------------------------------- 머리·꼬리

export function renderHeader(doc, ctx = {}) {
  const s = doc.settings || {};
  const logo = s.logo || LOGO_FALLBACK;
  const h = doc.header || {};
  const menus = (doc.menus || []).filter((m) => m.visible !== false);
  const user = ctx.user;
  const ctas = user
    ? `<a class="btn btn-primary btn-sm" href="/app">내 바다</a>`
    : `${h.ctaPrimary?.label ? `<a class="btn btn-primary btn-sm" ${linkAttrs(h.ctaPrimary.href)}>${e(h.ctaPrimary.label)}</a>` : ''}${h.ctaSecondary?.label ? `<a class="btn btn-ghost btn-sm" ${linkAttrs(h.ctaSecondary.href)}>${e(h.ctaSecondary.label)}</a>` : ''}`;
  const mobileCtas = user
    ? '<a class="nav-cta-mobile" href="/app">내 바다</a>'
    : `${h.ctaPrimary?.label ? `<a class="nav-cta-mobile" ${linkAttrs(h.ctaPrimary.href)}>${e(h.ctaPrimary.label)}</a>` : ''}${h.ctaSecondary?.label ? `<a class="nav-cta-mobile ghost" ${linkAttrs(h.ctaSecondary.href)}>${e(h.ctaSecondary.label)}</a>` : ''}`;
  const topbars = (doc.sections || []).filter((x) => x.type === 'topbar' && x.visible !== false).map((x) => renderSection(x, ctx)).join('');
  const preview = ctx.preview
    ? `<div class="preview-bar" role="status">미리보기 — ${ctx.preview === 'draft' ? '초안입니다' : `${e(ctx.preview)} 버전입니다`}</div>`
    : '';
  return `${preview}${topbars}
  <header class="site-header" id="top">
    <div class="container header-inner">
      <a class="brand" href="/" aria-label="${e(s.siteName || '썸바다')} 홈"><img src="${url(logo)}" alt="" width="40" height="40"><span class="brand-name">${e(s.siteName || '썸바다')}</span></a>
      <nav class="nav" id="site-nav" aria-label="주요 메뉴">
        ${menus.map((m) => `<a ${linkAttrs(String(m.href || '').startsWith('#') && ctx.page !== 'home' ? `/${m.href}` : m.href, m.newTab)}>${e(m.label)}</a>`).join('')}
        ${mobileCtas}
      </nav>
      <div class="header-ctas">${ctas}</div>
      <button class="menu-toggle" type="button" aria-controls="site-nav" aria-expanded="false" aria-label="메뉴 열기"><span></span><span></span><span></span></button>
    </div>
  </header>`;
}

export function renderFooter(doc) {
  const s = doc.settings || {};
  const f = doc.footer || {};
  return `<footer class="site-footer">
    <div class="container footer-inner">
      <div class="footer-brand">
        <a class="brand" href="/"><span class="logo-chip"><img src="${url(s.logo || LOGO_FALLBACK)}" alt=""></span><span class="brand-name">${e(s.siteName || '썸바다')}</span></a>
        ${f.about ? `<p>${e(f.about)}</p>` : ''}
        ${(f.links || []).length ? `<nav class="footer-links" aria-label="바닥글 링크">${f.links.map((l) => `<a ${linkAttrs(l.href)}>${e(l.label)}</a>`).join('')}</nav>` : ''}
      </div>
      <div class="footer-meta">
        ${f.credit ? `<span class="footer-credit">${e(f.credit)}</span>` : ''}
        ${f.copyright ? `<p>${e(f.copyright)}</p>` : ''}
        <p class="footer-note">추천 상대에는 시연용 가상 데모 프로필이 섞여 있어요. 실제 가입한 회원도 추천될 수 있어요.</p>
      </div>
    </div>
  </footer>`;
}

export function renderFloat(doc) {
  const f = doc.floatCta || {};
  if (f.visible === false || !f.label) return '';
  const logo = doc.settings?.logo || LOGO_FALLBACK;
  return `<div class="float-cta" data-float-cta aria-hidden="true"><a class="float-btn" ${linkAttrs(f.href)}><img src="${url(logo)}" alt="">${e(f.label)}</a></div>`;
}

/** 요금 안내 한 덩어리 (CMS 섹션이 아니다). 문장은 pricingLines 가 설정값(ctx.pricing)으로 만든다. pricing 이 null(요금 끔)이면 그리지 않는다. */
function pricingBlock(pricing) {
  const items = pricingLines(pricing);
  if (!items.length) return '';
  return `<section class="section" id="pricing" aria-labelledby="pricing-title">
    <div class="container narrow">
      <div class="section-head"><h2 id="pricing-title">요금 안내</h2></div>
      <ul class="contact-points">${items.map((x) => `<li>${e(x)}</li>`).join('')}</ul>
    </div>
  </section>`;
}

/** 전체 화면: { header, main, footer, float }. ctx.pricing 이 있으면 요금 안내를 첫 FAQ·문의 섹션 앞에 (둘 다 없으면 맨 끝에) 넣는다. */
export function renderSite(doc, ctx = {}) {
  const c = { ...ctx, page: ctx.page || 'home', logo: doc.settings?.logo || LOGO_FALLBACK, siteName: doc.settings?.siteName };
  const shown = (doc.sections || []).filter((s) => s.visible !== false && s.type !== 'topbar');
  const parts = shown.map((s) => renderSection(s, c));
  const pricing = pricingBlock(c.pricing);
  if (pricing) {
    const at = shown.findIndex((s) => s.type === 'faq' || s.type === 'contact');
    parts.splice(at < 0 ? parts.length : at, 0, pricing);
  }
  const main = parts.join('\n');
  return { header: renderHeader(doc, c), main, footer: renderFooter(doc), float: renderFloat(doc) };
}

/** 주소의 #해시 → 요소 id (이상한 값이어도 예외 없이) */
export function anchorId(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** 트랙 타일 상세 (창에 보여 줄 내용) */
export function tileDetail(doc, sectionId, key, index) {
  const s = (doc.sections || []).find((x) => x.id === sectionId);
  if (!s) return null;
  const list = key === 'a' ? s.data.aTiles : s.data.bTiles;
  const t = list?.[index];
  if (!t) return null;
  return { group: key === 'a' ? s.data.aName : s.data.bName, dark: key === 'b', no: pad2(index + 1), title: t.title, sub: t.sub, detail: t.detail };
}
