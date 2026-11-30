// 不開瀏覽器：把 index.html 的 <script> 放進 Node vm，用假 DOM 驗證示範邏輯。
// 執行：node --test（在 repo 根目錄；Node 22 不接受 `node --test tests/` 這種資料夾參數）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(process.env.DEMO_HTML ?? new URL('../index.html', import.meta.url), 'utf8');
const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function load() {
  const els = {};
  const el = () => ({ innerHTML: '', value: '', scrollTop: 0, scrollHeight: 0,
    insertAdjacentHTML(_p, h) { this.innerHTML = h + this.innerHTML; },
    replaceChildren() { this.innerHTML = ''; } });
  const timers = [];
  const ctx = {
    document: { getElementById: id => (els[id] ??= el()) },
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    Math, String, Object, console,
  };
  vm.createContext(ctx);
  vm.runInContext(code + ';this.st=st;this.tours=tours;', ctx);
  const flush = () => { while (timers.length) timers.shift().fn(); };
  const type = v => { els.box ??= el(); els.box.value = v; ctx.send({ preventDefault() {} }); };
  return { ctx, els, flush, type, st: ctx.st };
}

test('頁面載入不出錯並畫出七個導覽按鈕', () => {
  const { els } = load();
  assert.equal((els.tour.innerHTML.match(/<button/g) || []).length, 7);
});

test('私訊送出後切換導覽，舊的延遲回覆不會跑進新的私訊', () => {
  const { ctx, st, type, flush } = load();
  ctx.go(5); type('測試');
  ctx.go(5); flush();
  assert.equal(st.dm.length, 3);
});

test('第五串收起的串被叫回時，不會讓在線分身超過四個', () => {
  const { ctx, st, type, flush } = load();
  ctx.go(2);
  ctx.active()[0].state = 'idle';
  const off = st.threads.find(t => t.state === 'off');
  ctx.openT(off.id); type('還在嗎');
  assert.ok(ctx.active().length <= 4, `在線 ${ctx.active().length}`);
  flush();
  assert.ok(ctx.active().length <= 4);
});

test('四串都在做事時叫回收起的串，會說要排隊而不是硬塞', () => {
  const { ctx, st, type } = load();
  ctx.go(2);
  st.threads.forEach(t => { if (t.state === 'idle') t.state = 'busy'; });
  const off = st.threads.find(t => t.state === 'off');
  ctx.openT(off.id); type('還在嗎');
  assert.equal(off.state, 'off');
  assert.match(off.msgs.at(-1).sys, /四串都在忙/);
});

test('叫回不是押金的串，回覆內容講的是那串自己的事', () => {
  const { ctx, st, type, flush } = load();
  ctx.go(2);
  ctx.active()[0].state = 'idle';
  const off = st.threads.find(t => t.state === 'off');
  ctx.openT(off.id); type('進度？'); flush();
  const last = off.msgs.at(-1).body;
  assert.ok(!last.includes('押金'), last);
  assert.ok(last.includes(off.title.slice(0, 10)));
});

test('押金那串叫回時維持原本的示範台詞', () => {
  const { ctx, st, type, flush } = load();
  ctx.go(3); type('做好了嗎'); flush();
  assert.match(st.threads[0].msgs.at(-1).body, /押金抓的是 Ragic/);
});

test('每次切換導覽，時間都從 09:1x 重新開始', () => {
  const { ctx, st } = load();
  for (let i = 0; i < 30; i++) ctx.go(1);
  assert.match(st.dm[0].t, /^09:1/);
});
