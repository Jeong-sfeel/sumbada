// [소스 확인] 관리자 [디자인]·[게시판] 의 두 칸 배치는 좁은 화면에서 한 칸이 된다.
// 화면 검수 15차: 칸 너비를 인라인 style 로 정해 두어 좁은 화면 규칙(@media)이 지고, 390 폭에서 칸이 160~180px 로 눌렸다.
// 이 시험은 소스의 글자만 본다 (실제 배치는 화면 검수가 본다).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('[소스 확인] the design and posts screens set their two-column grid with a class, not an inline style', () => {
  for (const [file, cls] of [['public/assets/js/admin/pages/design.js', 'editor-design'], ['public/assets/js/admin/pages/posts.js', 'editor-posts']]) {
    const src = read(file);
    assert.ok(src.includes(`<div class="editor ${cls}">`), `${file}: ${cls} 클래스를 써요`);
    assert.ok(!/class="editor[^"]*"\s+style=/.test(src), `${file}: .editor 에 인라인 style 을 쓰지 않아요`);
  }
});

test('[소스 확인] admin.css gives both two-column editors a single column inside the 960px rule', () => {
  const css = read('public/assets/css/admin.css');
  const at = css.indexOf('@media (max-width: 960px)');
  assert.ok(at > 0);
  const block = css.slice(at, css.indexOf('@media', at + 10));
  assert.match(block, /\.editor, \.editor\.editor-design, \.editor\.editor-posts \{ grid-template-columns: 1fr; \}/);
  // 넓은 화면의 두 칸 규칙은 @media 밖에 있다
  const head = css.slice(0, css.indexOf('@media'));
  assert.ok(head.includes('.editor.editor-design { grid-template-columns:') && head.includes('.editor.editor-posts { grid-template-columns:'));
});
