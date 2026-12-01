// 補測試：時間顯示跨整點、使用者輸入跳脫、#交辦 開新串的分身上限，以及示範頁不對外送資料。
// 不開瀏覽器、不連外：把 index.html 的 <script> 放進 Node vm 用假 DOM 跑。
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
  return { ctx, els, flush, type, st: ctx.st, timers };
}

// ── 1. 日期時間：訊息時間戳跨整點要正確進位、補零 ──
test('訊息時間在 09:59 之後進位成 10:00，分鐘一律兩位數', () => {
  const { ctx } = load();
  vm.runInContext('clock=9*60+58', ctx);
  assert.equal(vm.runInContext('tick()', ctx), '09:59');
  assert.equal(vm.runInContext('tick()', ctx), '10:00');
  assert.equal(vm.runInContext('tick()', ctx), '10:01');
});

test('同一段導覽裡，訊息時間只會往後走不會倒退', () => {
  const { ctx, st, type, flush } = load();
  ctx.go(1);
  const t = st.threads[0];
  ctx.openT(t.id);
  type('一'); flush(); type('二'); flush();
  const times = Array.from(t.msgs, x => x.t); // 轉成本環境的陣列，避免跨 vm 比對原型失敗
  const sorted = [...times].sort();
  assert.deepEqual(times, sorted);
});

// ── 2. 使用者輸入（外部資料）畫到畫面前要跳脫，不能變成 HTML ──
test('在 #交辦 打 HTML 標籤，標題列、側欄、串卡片都只顯示文字', () => {
  const { ctx, els, type, flush, st } = load();
  ctx.go(0);
  const evil = '<img src=x onerror=alert(1)>&';
  type(evil); flush();
  const tid = st.thread;
  for (const id of ['top', 'side', 'msgs']) {
    assert.ok(!els[id].innerHTML.includes('<img'), `${id} 出現未跳脫的 <img`);
  }
  assert.ok(els.side.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;&amp;'));
  ctx.openT(null); // 回 #交辦 看串卡片
  assert.ok(!els.msgs.innerHTML.includes('<img'));
  assert.ok(st.threads.some(t => t.id === tid));
});

test('私訊打 HTML 標籤也只顯示文字', () => {
  const { ctx, els, type } = load();
  ctx.go(5);
  type('<script>x()</script>');
  assert.ok(!els.msgs.innerHTML.includes('<script>'));
  assert.ok(els.msgs.innerHTML.includes('&lt;script&gt;x()&lt;/script&gt;'));
});

test('只打空白不會送出、不會開串', () => {
  const { ctx, st, type, timers } = load();
  ctx.go(0);
  type('   ');
  assert.equal(st.threads.length, 0);
  assert.equal(timers.length, 0);
});

// ── 3. 對外寫入前的檢查：#交辦 開新串時分身上限四個 ──
test('四串在線且有一串在等妳，再開新串會先收起等妳的那串，在線維持四個', () => {
  const { ctx, st, type, flush } = load();
  ctx.go(1); // 三忙一閒
  const idle = st.threads.find(t => t.state === 'idle');
  ctx.openT(null);
  type('第五件事');
  assert.equal(ctx.active().length, 4);
  assert.equal(idle.state, 'off');
  assert.match(idle.msgs.at(-1).sys, /收起來騰位子/);
  flush();
  assert.ok(ctx.active().length <= 4);
});

test('四串都在做事時開新串，新串排隊不上線，也不會排程假回覆', () => {
  const { ctx, st, type, timers } = load();
  ctx.go(1);
  st.threads.forEach(t => { t.state = 'busy'; });
  ctx.openT(null);
  type('第五件事');
  const t = st.threads.at(-1);
  assert.equal(t.state, 'off');
  assert.match(t.msgs.at(-1).sys, /四串都在忙/);
  assert.equal(ctx.active().length, 4);
  assert.equal(timers.length, 0);
});

test('示範頁不含任何對外送資料的寫法（橫幅承諾「不會真的送出」）', () => {
  for (const bad of [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /sendBeacon/, /<form[^>]*action=/i, /\bimport\s*\(/]) {
    assert.ok(!bad.test(html), `出現 ${bad}`);
  }
});
