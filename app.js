/* =========================================================
   食事ログ  app.js（GitHub Pages）
   - 食費：資産管理シートの「支出」を、食事ログGASで読む（入力は資産管理アプリだけ）
   - 記録：睡眠・体調・献立チェック・体重 → 端末に保存し、GASで「_meal」シートへ
   - 写真：GASでGoogleドライブ「食事写真」へ
   ========================================================= */
(function () {
'use strict';

/* ---------- 献立（最新案） ---------- */
const PLAN_VER = 3;
const PLAN_MEALS = ['朝：プロテイン1杯＋クレアチン5g', '丼①：玄米2杯・納豆・めかぶ・キムチ半分・卵1個・鯖缶', '間食（配達の休憩）：玄米おにぎり3個＋バナナ2本＋牛乳200ml', '丼②：玄米2杯・納豆・めかぶ・キムチ半分・卵2個・むね肉100g', '味噌汁（冷凍野菜入り）'];
const PLAN_LIST = [['玄米ごはん（7杯）', 252], ['納豆（2パック）', 70], ['めかぶ（2パック）', 80], ['キムチ（50g）', 50], ['卵（3個）', 93], ['鶏むね肉（100g）', 125], ['鯖水煮缶（1缶）', 200],
  ['バナナ（2本）', 80], ['味噌汁', 40], ['冷凍野菜', 50], ['牛乳（200ml・1Lパック）', 50], ['プロテイン（1杯）', 120], ['クレアチン（5g）', 25]];
const SHOP = ['玄米 3.5合×7日分（約2.5kg）', '納豆 3パック×5', 'めかぶ 3パック×5', 'キムチ 350g', '卵 10個×2', '鶏むね肉 700g（買った日にまとめて加熱→3日分冷蔵・4日分冷凍）', '鯖水煮缶 7缶（食塩不使用があればそれ）',
  'バナナ 14本', '牛乳 1L×2', 'インスタント味噌汁 7食', '冷凍野菜 350g', '（残りが少なければ）プロテイン・クレアチン'];
const KINDS = ['丼①', '丼②', '間食', '外食・コンビニ', 'その他'];

/* ---------- 小物 ---------- */
const $ = id => document.getElementById(id);
const pad = n => (n < 10 ? '0' : '') + n;
const fmt = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const todayStr = () => fmt(new Date());
const monthOf = s => String(s).slice(0, 7);
const daysIn = m => new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
const yen = v => '¥' + Math.round(v || 0).toLocaleString('ja-JP');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const x = parseFloat(v); return isFinite(x) ? x : null; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const stamp = t => { const d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
function lastDays(n) { const a = [], d = new Date(); for (let i = 0; i < n; i++) { a.push(fmt(d)); d.setDate(d.getDate() - 1); } return a; }
function weekKey() { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return fmt(d); }
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
};
function toast(m, ms) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms || 2200); }

/* ---------- データ ---------- */
function defaults() {
  return {
    settings: { fixedBudget: 40000, income: 0, lifeRate: 12, foodRate: 60, meals: PLAN_MEALS.slice(), shop: SHOP.join('\n') },
    list: PLAN_LIST.map(r => r.slice()), days: {}, shopChk: {}, planVer: PLAN_VER
  };
}
function normalize(x) {
  const d = defaults();
  if (!x || typeof x !== 'object') return d;
  const s = x.settings || {};
  ['fixedBudget', 'income', 'lifeRate', 'foodRate', 'meals', 'shop'].forEach(k => { if (s[k] !== undefined) d.settings[k] = s[k]; });
  if (Array.isArray(x.list) && x.list.length) d.list = x.list;
  if (x.days && typeof x.days === 'object') d.days = x.days;
  if (x.shopChk && typeof x.shopChk === 'object') d.shopChk = x.shopChk;
  d.planVer = x.planVer;
  if (d.planVer !== PLAN_VER) { d.list = PLAN_LIST.map(r => r.slice()); d.settings.meals = PLAN_MEALS.slice(); d.settings.shop = SHOP.join('\n'); d.settings.fixedBudget = 40000; d.planVer = PLAN_VER; }
  return d;
}
let S = normalize(LS.get('ml.state', null));
const D = LS.get('ml.dev', { url: '', token: '' });
let SAVED = LS.get('ml.saved', {});       // 最後にGASへ送れた各キーの中身
let FOOD = LS.get('ml.food', { at: 0, rows: [] });
let PHOTOS = LS.get('ml.photos', []);
let TOUCHED = LS.get('ml.touched', false); // この端末で記録したことがあるか

/* 保存単位：settings ＋ 月ごとの記録 */
function parts(st) {
  const p = { settings: JSON.stringify({ settings: st.settings, list: st.list, shopChk: st.shopChk, planVer: st.planVer }) }, by = {};
  Object.keys(st.days).forEach(k => { const m = monthOf(k); (by[m] = by[m] || {})[k] = st.days[k]; });
  Object.keys(by).forEach(m => { p['m-' + m] = JSON.stringify(by[m]); });
  return p;
}
function fromParts(p) {
  const st = { days: {} };
  Object.keys(p).forEach(k => {
    let v; try { v = JSON.parse(p[k]); } catch (e) { return; }
    if (k === 'settings') Object.assign(st, v);
    else if (k.indexOf('m-') === 0) Object.assign(st.days, v);
  });
  return normalize(st);
}

/* ---------- GAS ---------- */
const API = {
  on: () => !!(D.url && D.token),
  async get(action, params) {
    const u = new URL(D.url); u.searchParams.set('action', action); u.searchParams.set('token', D.token);
    Object.entries(params || {}).forEach(([k, v]) => u.searchParams.set(k, v));
    const r = await fetch(u.toString(), { redirect: 'follow' }); const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'GASエラー'); return j;
  },
  async post(body) {
    const r = await fetch(D.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({}, body, { token: D.token })) });
    const j = await r.json(); if (!j.ok) throw new Error(j.error || 'GASエラー'); return j;
  }
};
function pill(state, text) { const p = $('sync'); p.className = 'pill ' + state; p.querySelector('span').textContent = text; }
function syncPill() {
  if (!API.on()) return pill('bad', '未接続');
  const dirty = Object.keys(parts(S)).some(k => parts(S)[k] !== SAVED[k]);
  pill(dirty ? 'warn' : 'ok', dirty ? '未送信あり' : '保存済み');
}

let saveTimer = null, saving = false;
function persist() {
  if (!TOUCHED) { TOUCHED = true; LS.set('ml.touched', true); }
  LS.set('ml.state', S); clearTimeout(saveTimer); saveTimer = setTimeout(push, 800); syncPill();
}
async function push() {
  if (!API.on()) return syncPill();
  if (saving) { saveTimer = setTimeout(push, 600); return; }
  const p = parts(S), send = {};
  Object.keys(p).forEach(k => { if (p[k] !== SAVED[k]) send[k] = p[k]; });
  if (!Object.keys(send).length) return syncPill();
  saving = true; pill('warn', '保存中…');
  try { await API.post({ action: 'save', parts: send }); Object.assign(SAVED, send); LS.set('ml.saved', SAVED); }
  catch (e) { toast('保存できませんでした。端末には残っています', 3000); }
  saving = false; syncPill();
}
async function pull() {
  if (!API.on()) return;
  try {
    const j = await API.get('load'), server = {}, local = parts(S), merged = {};
    Object.keys(j.parts || {}).forEach(k => { server[k] = j.parts[k].json; });
    const keys = new Set(Object.keys(server).concat(Object.keys(local)));
    keys.forEach(k => {
      const localChanged = TOUCHED && local[k] !== undefined && local[k] !== SAVED[k];
      merged[k] = localChanged || server[k] === undefined ? local[k] : server[k];
      if (server[k] !== undefined && !localChanged) SAVED[k] = server[k];
    });
    S = fromParts(merged); LS.set('ml.state', S); LS.set('ml.saved', SAVED);
    render(); push();
  } catch (e) { pill('bad', '接続エラー'); }
}

/* ---------- 食費（支出シート） ---------- */
let foodBusy = false, foodErr = '';
async function loadFood(force) {
  if (!API.on() || foodBusy) return;
  if (!force && Date.now() - FOOD.at < 120000) return;
  foodBusy = true; foodErr = ''; renderSoft();
  const d = new Date(); d.setDate(d.getDate() - 35);
  let from = fmt(d); const vm = (viewMonth || monthOf(todayStr())) + '-01'; if (vm < from) from = vm;
  try { const j = await API.get('food', { from: from }); FOOD = { at: Date.now(), from: from, rows: j.rows || [] }; LS.set('ml.food', FOOD); }
  catch (e) { foodErr = e.message || '読み込めませんでした'; }
  foodBusy = false; render();
}
const isSnack = r => r.cat === '嗜好品';
const monthRows = m => FOOD.rows.filter(r => monthOf(r.date) === m);
function budgetFor(m) {
  const s = S.settings;
  if (m >= '2027-01' && s.income > 0) return { amt: Math.round(s.income * s.lifeRate / 100 * s.foodRate / 100), mode: 'ratio' };
  return { amt: s.fixedBudget, mode: 'fixed' };
}
const planPerDay = () => S.list.reduce((a, r) => a + (Number(r[1]) || 0), 0);
const dayRec = k => S.days[k] || (S.days[k] = {});

/* ---------- 画面 ---------- */
const ICONS = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  photo: '<rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/>',
  menu: '<path d="M4 14h16a8 8 0 0 1-16 0z"/><path d="M8 10c0-2 1-3 1-5M12 10c0-2 1-3 1-5M16 10c0-2 1-3 1-5"/>',
  sleep: '<path d="M20 15A8 8 0 1 1 9 4a6.5 6.5 0 0 0 11 11z"/>',
  review: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  conf: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
};
const TABS = [['home', 'ホーム'], ['photo', '食事'], ['menu', '献立'], ['sleep', '睡眠'], ['review', '振り返り'], ['conf', '設定']];
let tab = LS.get('ml.tab', 'home'), viewMonth = null;

function render() {
  $('tabs').innerHTML = TABS.map(([k, l]) => `<button data-act="tab" data-t="${k}" class="${tab === k ? 'on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>${l}</button>`).join('');
  if (!API.on() && tab !== 'conf') { $('view').innerHTML = `<div class="banner">GASが未設定です。<a href="#" data-act="tab" data-t="conf">設定</a>で食事ログGASのURLと合言葉を入れてください。</div>` + V[tab](); return; }
  $('view').innerHTML = V[tab]();
}
function renderSoft() { const a = document.activeElement; if (!a || a === document.body) render(); }
function seg(field, val, labels, start) {
  return '<div class="seg">' + labels.map((l, i) => { const v = start + i; return `<button data-act="set" data-f="${field}" data-v="${v}" class="${val === v ? 'on' : ''}">${esc(l)}</button>`; }).join('') + '</div>';
}
function sleepInput(d) {
  return `<label class="f">睡眠時間（時間）</label><input type="number" inputmode="decimal" step="0.5" min="0" max="14" data-field="sleep" value="${d.sleep != null ? d.sleep : ''}" placeholder="例：6.5">
  <div class="chips">${[4, 5, 6, 7, 8].map(v => `<button class="chip ${d.sleep === v ? 'on' : ''}" data-act="set" data-f="sleep" data-v="${v}">${v}h</button>`).join('')}</div>`;
}
function rowItem(r) {
  return `<div class="li"><div class="grow"><b>${esc(r.item || r.shop)}${isSnack(r) ? '<span class="badge red">消耗食品</span>' : ''}</b><span class="t">${esc(r.date.slice(5))}${r.time ? ' ' + esc(r.time) : ''}・${esc(r.shop)}・${esc(r.cat)}</span></div><b class="n">${yen(r.amount)}</b></div>`;
}
function advice(d, t) {
  const a = [];
  if (d.sleep == null) return [['まず睡眠時間を入れてください', '入れると、今日の注意点がここに出ます。']];
  if (d.sleep < 5) {
    a.push(['寝不足の日（' + d.sleep + '時間）', '食欲が増えて、塩気の強いものが欲しくなりやすい日です。今日は買い物に行かない。配達前に20〜30分の仮眠を。']);
    const tb = FOOD.rows.filter(r => r.date === t);
    if (tb.length) a.unshift(['寝不足の日に買い物が記録されています', '今日 ' + tb.length + '件・' + yen(tb.reduce((x, r) => x + r.amount, 0)) + '。今日はこれ以上買わない。', 1]);
  } else if (d.sleep < 6) a.push(['少し短めの睡眠', '衝動が出やすい日です。食事を抜かず、決めた時間に食べる。']);
  if (d.cond != null && d.cond <= 2) a.push(['体調が低めの日', '量をこなすより休むことを優先。汁物で温かくして、塩分は控えめに。']);
  if (!a.length) a.push(['安定している日', '固定セットをそのまま進めるだけで大丈夫です。']);
  return a;
}

const V = {};
V.home = function () {
  const t = todayStr(), cur = monthOf(t); if (!viewMonth) viewMonth = cur;
  const m = viewMonth, b = budgetFor(m), rs = monthRows(m), isCur = m === cur;
  const spent = rs.reduce((a, r) => a + r.amount, 0), rem = b.amt - spent, dl = isCur ? daysIn(m) - new Date().getDate() + 1 : 0;
  const pct = b.amt > 0 ? Math.min(100, spent / b.amt * 100) : 0;
  const g = { '自炊': 0, '手軽めし': 0, '嗜好品': 0, 'その他': 0 };
  rs.forEach(r => { const k = g[r.cat] !== undefined ? r.cat : 'その他'; g[k] += r.amount; });
  let h = `<div class="card hero">
    <div class="btns" style="align-items:center;margin-bottom:4px"><button class="btn g sm" style="flex:none" data-act="mprev" aria-label="前の月">◀</button><div class="lbl" style="flex:1;text-align:center">${+m.slice(5)}月の食費・${b.mode === 'ratio' ? '収入の割合' : '固定予算'}</div><button class="btn g sm" style="flex:none" data-act="mnext" aria-label="次の月">▶</button></div>
    <div class="big n">${yen(spent)} <small>/ ${yen(b.amt)}</small></div>
    <div class="bar${rem < 0 ? ' over' : ''}"><div style="width:${pct.toFixed(1)}%"></div></div>
    <div class="grid2"><div class="kpi"><span>残り</span><b class="n" style="color:${rem < 0 ? 'var(--red)' : 'var(--text)'}">${yen(rem)}</b></div><div class="kpi"><span>${isCur && dl > 0 ? '月末まで1日あたり' : '1日平均'}</span><b class="n">${isCur && dl > 0 ? yen(Math.max(0, rem) / dl) : yen(spent / daysIn(m))}</b></div></div>
    <div class="grid4">${Object.keys(g).map(k => `<div class="kpi"><b class="n">${yen(g[k])}</b><span>${k === '嗜好品' ? '消耗食品' : k}</span></div>`).join('')}</div>
    <div class="btns" style="align-items:center;margin-top:12px"><span class="t" style="flex:1">${foodBusy ? '支出シートを読み込み中…' : FOOD.at ? '支出シート：' + stamp(FOOD.at) + ' 時点' : '支出シートはまだ読んでいません'}</span><button class="btn g sm" style="flex:none" data-act="food"${foodBusy ? ' disabled' : ''}>更新</button></div>
    ${foodErr ? `<div class="adv warn"><b>支出シートを読めませんでした</b><span>${esc(foodErr)}</span></div>` : ''}
  </div>`;
  const d = S.days[t] || {};
  h += `<div class="card"><h3>今日の記録<small>${t.slice(5).replace('-', '/')}</small></h3>${sleepInput(d)}<label class="f">体調（1 悪い 〜 5 良い）</label>${seg('cond', d.cond, ['1', '2', '3', '4', '5'], 1)}</div>`;
  const done = d.meals || [];
  h += `<div class="card"><h3>今日の献立<small>食べたらチェック</small></h3>${S.settings.meals.map((x, i) => `<label class="chk"><input type="checkbox" data-act="meal" data-i="${i}"${done.indexOf(i) >= 0 ? ' checked' : ''}><span class="box"></span><span>${esc(x)}</span></label>`).join('')}</div>`;
  h += `<div class="card"><h3>今日の提案</h3>${advice(d, t).map(x => `<div class="adv${x[2] ? ' warn' : ''}"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('')}</div>`;
  const recent = rs.slice().sort((a, b2) => (b2.date + b2.time) > (a.date + a.time) ? 1 : -1).slice(0, 6);
  h += `<div class="card"><h3>最近の食費<small>資産管理のシートから</small></h3>${recent.length ? recent.map(rowItem).join('') : '<div class="empty">この月の食費の記録はまだありません。</div>'}</div>`;
  return h;
};

let photoBusy = false, upBusy = false, delArm = null, pickBlob = null, pickUrl = '';
V.photo = function () {
  let h = `<div class="card"><h3>食事の写真を記録</h3>
    <div class="drop${pickUrl ? ' has' : ''}" data-act="pick" style="${pickUrl ? `background-image:url(${pickUrl})` : ''}">タップして撮影・選択</div>
    <label class="f">何の食事？</label><select id="pk">${KINDS.map(k => `<option>${k}</option>`).join('')}</select>
    <label class="f">メモ（任意）</label><input id="pm" type="text" placeholder="例：卵を2個にした">
    <div style="margin-top:14px"><button class="btn full" data-act="upload"${upBusy ? ' disabled' : ''}>${upBusy ? '保存中…' : '写真を保存'}</button></div></div>`;
  h += `<div class="card"><h3>直近の食事<small>${PHOTOS.length}枚</small></h3>`;
  if (photoBusy && !PHOTOS.length) h += '<div class="spin"></div>';
  else if (!PHOTOS.length) h += '<div class="empty">まだありません。食べる前に1枚撮るだけで、量の見直しに使えます。</div>';
  else h += '<div class="ph">' + PHOTOS.map(p => `<figure><img alt="${esc(p.kind)}" src="data:image/jpeg;base64,${esc(p.thumb)}" loading="lazy"><figcaption>${esc(p.kind)}<span class="t">${esc(p.date.slice(5))} ${esc(p.time)}${p.memo ? '・' + esc(p.memo) : ''}</span><button class="x" data-act="delphoto" data-id="${esc(p.id)}">${delArm === p.id ? '本当に削除' : '削除'}</button></figcaption></figure>`).join('') + '</div>';
  return h + '</div>';
};
async function loadPhotos() {
  if (!API.on() || photoBusy) return;
  photoBusy = true; if (tab === 'photo') renderSoft();
  try { const j = await API.get('photos', { limit: 24 }); PHOTOS = j.list || []; LS.set('ml.photos', PHOTOS); } catch (e) { toast('写真を読み込めませんでした'); }
  photoBusy = false; if (tab === 'photo') renderSoft();
}
function shrink(file, max, q) {
  return new Promise(res => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => { const sc = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', q).split(',')[1]); };
    img.onerror = () => { URL.revokeObjectURL(u); res(null); };
    img.src = u;
  });
}
async function doUpload() {
  if (!pickBlob) return toast('先に写真を選んでください');
  if (!API.on()) return toast('先に設定でGASを入れてください');
  const kind = $('pk').value, memo = $('pm').value.trim(), n = new Date();
  upBusy = true; render();
  try {
    const full = await shrink(pickBlob, 1280, 0.8), thumb = await shrink(pickBlob, 360, 0.6);
    if (!full || !thumb) throw new Error('画像を読み込めませんでした');
    await API.post({ action: 'addPhoto', date: fmt(n), time: pad(n.getHours()) + ':' + pad(n.getMinutes()), kind: kind, memo: memo, full: full, thumb: thumb });
    pickBlob = null; if (pickUrl) URL.revokeObjectURL(pickUrl); pickUrl = '';
    toast('保存しました'); upBusy = false; await loadPhotos();
  } catch (e) { toast('保存できませんでした：' + e.message, 3500); }
  upBusy = false; render();
}

V.menu = function () {
  const pd = planPerDay(), m = monthOf(todayStr()), dm = daysIn(m), b = budgetFor(m);
  const wk = weekKey(), chk = (S.shopChk || {})[wk] || [], shop = String(S.settings.shop || '').split('\n').map(x => x.trim()).filter(Boolean);
  let h = `<div class="card"><h3>今週の買い物リスト<small>週1回・これ以外は買わない</small></h3>${shop.map((x, i) => `<label class="chk"><input type="checkbox" data-act="shop" data-i="${i}"${chk.indexOf(i) >= 0 ? ' checked' : ''}><span class="box"></span><span>${esc(x)}</span></label>`).join('')}<p class="sub" style="margin:10px 0 0">チェックは毎週月曜にリセット。中身は設定で変えられます。</p></div>`;
  h += `<div class="card"><h3>固定セット<small>毎日同じ</small></h3>${S.settings.meals.map(x => `<div class="kv"><span style="color:var(--text)">${esc(x)}</span></div>`).join('')}<p class="sub" style="margin:10px 0 0">約2,960kcal・たんぱく質 約130g（概算）</p></div>`;
  h += `<div class="card"><h3>概算<small>1日あたり</small></h3>${S.list.map(r => `<div class="kv"><span>${esc(r[0])}</span><span class="n">${yen(Number(r[1]) || 0)}</span></div>`).join('')}
    <div class="kv"><span>1日あたり</span><span class="n">${yen(pd)}</span></div><div class="kv"><span>1週間</span><span class="n">${yen(pd * 7)}</span></div><div class="kv"><span>${dm}日分</span><span class="n">${yen(pd * dm)}</span></div>
    <div class="kv"><span>予算との差（予備）</span><span class="n" style="color:${b.amt - pd * dm < 0 ? 'var(--red)' : 'var(--green)'}">${yen(b.amt - pd * dm)}</span></div></div>`;
  h += `<div class="card"><h3>ポテチ対策のルール</h3>
    <div class="adv"><b>ポテチ枠</b><span>週1回・小袋1つまで。</span></div>
    <div class="adv"><b>消耗食品</b><span>資産管理のカテゴリ「嗜好品」（飲み物・お菓子・おつまみなど）は「消耗食品」として、回数と金額を振り返りで見ます。</span></div>
    <div class="adv"><b>欲しくなったら</b><span>水1杯 → 10分待つ → 間食のおにぎりを1個先に食べる。</span></div>
    <div class="adv"><b>買い物</b><span>週1回、リストの物だけ。睡眠が短い日は行かない。</span></div></div>`;
  return h;
};

V.sleep = function () {
  const t = todayStr(), d = S.days[t] || {}, days = lastDays(14);
  const vals = days.map(k => S.days[k] && S.days[k].sleep).filter(v => v != null);
  let h = `<div class="card"><h3>今日の睡眠<small>${t.slice(5).replace('-', '/')}</small></h3>${sleepInput(d)}</div>`;
  h += `<div class="card"><h3>直近14日<small>平均 ${vals.length ? avg(vals).toFixed(1) + '時間' : '—'}</small></h3>${days.map(k => { const s = S.days[k] && S.days[k].sleep; return `<div class="sl"><span class="t">${k.slice(5).replace('-', '/')}</span><span class="tr"><div class="${s != null && s < 5 ? 'low' : ''}" style="width:${s != null ? Math.min(100, s * 10) : 0}%"></div></span><b class="n">${s != null ? s + 'h' : '—'}</b></div>`; }).join('')}<p class="sub" style="margin:10px 0 0">赤は5時間未満の日。塩気の強いものが欲しくなりやすい日です。</p></div>`;
  const sd = {}; FOOD.rows.forEach(r => { if (isSnack(r)) sd[r.date] = 1; });
  const sh = [], ok = [];
  lastDays(28).forEach(k => { const x = S.days[k]; if (!x || x.sleep == null) return; const v = sd[k] ? 1 : 0; if (x.sleep < 5) sh.push(v); else if (x.sleep >= 6) ok.push(v); });
  h += '<div class="card"><h3>睡眠と消耗食品の関係<small>直近28日</small></h3>';
  if (sh.length >= 3 && ok.length >= 3) {
    const a1 = avg(sh) * 100, a2 = avg(ok) * 100;
    h += `<div class="kv"><span>5時間未満の日（${sh.length}日）に買った割合</span><span>${Math.round(a1)}%</span></div><div class="kv"><span>6時間以上の日（${ok.length}日）に買った割合</span><span>${Math.round(a2)}%</span></div>
      <div class="adv"><b>${a1 - a2 >= 20 ? '寝不足の日に消耗食品を買いやすい傾向があります' : '今のところ、睡眠との強い関係は見えません'}</b><span>資産管理の「嗜好品」で数えています。日数が少ないうちは目安です。</span></div>`;
  } else h += `<div class="sub">比べるには、5時間未満の日と6時間以上の日が、それぞれ3日以上必要です（今：${sh.length}日と${ok.length}日）。</div>`;
  return h + '</div>';
};

V.review = function () {
  const days = lastDays(14), rec = days.filter(k => S.days[k] && Object.keys(S.days[k]).length);
  const sleeps = [], conds = []; rec.forEach(k => { const d = S.days[k]; if (d.sleep != null) sleeps.push(d.sleep); if (d.cond != null) conds.push(d.cond); });
  const snacks = FOOD.rows.filter(r => isSnack(r) && days.indexOf(r.date) >= 0), sd = {}; snacks.forEach(r => { sd[r.date] = 1; });
  const ft = FOOD.rows.filter(r => days.indexOf(r.date) >= 0).reduce((a, r) => a + r.amount, 0);
  const tw = (S.days[todayStr()] || {}).weight, ws = Object.keys(S.days).sort().filter(k => S.days[k].weight != null);
  let h = `<div class="card"><h3>体重<small>週1回・朝に量る</small></h3><label class="f">今日の体重（kg）</label><input type="number" inputmode="decimal" step="0.1" data-field="weight" value="${tw != null ? tw : ''}" placeholder="例：65.0">`;
  if (ws.length >= 2) {
    const k0 = ws[Math.max(0, ws.length - 3)], k1 = ws[ws.length - 1], w0 = S.days[k0].weight, w1 = S.days[k1].weight, df = w1 - w0;
    h += `<div class="kv" style="margin-top:8px"><span>${k0.slice(5)} → ${k1.slice(5)}</span><span>${w0} → ${w1}kg</span></div>`;
    if (df <= -0.5) h += `<div class="adv warn"><b>体重が減っています（${df.toFixed(1)}kg）</b><span>エネルギーが足りていません。玄米を1日1杯増やしてください（約230kcal）。</span></div>`;
    else if (df >= 1) h += `<div class="adv"><b>体重が増えています（+${df.toFixed(1)}kg）</b><span>おにぎりを1個減らして様子を見てください。</span></div>`;
    else h += '<div class="adv"><b>体重は安定しています</b><span>今の量で足りています。</span></div>';
  } else h += '<p class="sub" style="margin:10px 0 0">2回以上記録すると、量の調整案が出ます。基準：身長178cm・体重65kg。</p>';
  h += '<p class="sub" style="margin:10px 0 0">クレアチンを始めて最初の2〜4週間は、筋肉に水分がたまって約1kg増えることがあります。その間の増加では量を減らさないでください。</p></div>';
  h += `<div class="card"><h3>直近14日<small>記録した日：${rec.length}日</small></h3>
    <div class="kv"><span>平均睡眠</span><span>${sleeps.length ? avg(sleeps).toFixed(1) + '時間' : '—'}</span></div>
    <div class="kv"><span>平均体調</span><span>${conds.length ? avg(conds).toFixed(1) + ' / 5' : '—'}</span></div>
    <div class="kv"><span>食費（1日平均）</span><span class="n">${yen(ft)}（${yen(ft / 14)}）</span></div>
    <div class="kv"><span>消耗食品の購入</span><span class="n">${snacks.length}回・${yen(snacks.reduce((a, r) => a + r.amount, 0))}</span></div>
    <div class="kv"><span>消耗食品を買わなかった日</span><span style="color:var(--green)">${days.filter(k => !sd[k]).length} / 14日</span></div></div>`;
  const w = lastDays(7), wn = FOOD.rows.filter(r => isSnack(r) && w.indexOf(r.date) >= 0).length;
  const wa=FOOD.rows.filter(r => isSnack(r) && w.indexOf(r.date) >= 0).reduce((a, r) => a + r.amount, 0);
  h += `<div class="card"><h3>消耗食品<small>直近7日</small></h3><div class="kv"><span>回数</span><span class="n">${wn}回</span></div><div class="kv"><span>金額</span><span class="n">${yen(wa)}</span></div></div>`;
  return h;
};

V.conf = function () {
  const s = S.settings;
  return `<div class="card"><h3>食事ログGAS</h3>
    <label class="f">ウェブアプリURL</label><input id="c_url" value="${esc(D.url)}" placeholder="https://script.google.com/macros/s/.../exec">
    <label class="f">合言葉（GASのTOKENと同じ）</label><input id="c_tok" value="${esc(D.token)}">
    <div style="margin-top:12px"><button class="btn full" data-act="conn">保存して接続テスト</button></div>
    <p class="sub" style="margin:10px 0 0">資産管理・配達トラッカー・せどり管理とは別のGASです。URLを取り違えないよう注意してください。</p></div>
  <div class="card"><h3>予算</h3>
    <label class="f">固定予算（円・〜2026年12月）</label><input type="number" id="s_fb" inputmode="numeric" value="${s.fixedBudget}">
    <label class="f">配達収入（円／月・2027年1月から使う）</label><input type="number" id="s_in" inputmode="numeric" value="${s.income || ''}" placeholder="例：350000">
    <div class="row" style="display:flex;gap:8px"><div style="flex:1"><label class="f">生活費の割合（%）</label><input type="number" id="s_lr" value="${s.lifeRate}"></div><div style="flex:1"><label class="f">そのうち食費（%）</label><input type="number" id="s_fr" value="${s.foodRate}"></div></div>
    <p class="sub" style="margin:10px 0 0">食費として数えるのは、支出シートの区分「食費」、カテゴリ「嗜好品」、品目に「プロテイン」「クレアチン」を含む行です。</p></div>
  <div class="card"><h3>固定セット</h3>
    <label class="f">食べる物（1行に1つ）</label><textarea id="s_meals">${esc(s.meals.join('\n'))}</textarea>
    <label class="f">概算リスト（名前,1日あたりの円）</label><textarea id="s_list">${esc(S.list.map(r => r[0] + ',' + r[1]).join('\n'))}</textarea>
    <label class="f">週の買い物リスト（1行に1つ）</label><textarea id="s_shop">${esc(s.shop || '')}</textarea>
    <div style="margin-top:12px"><button class="btn full" data-act="saveconf">設定を保存</button></div></div>
  <div class="card"><h3>データの書き出し・取り込み</h3><p class="sub" style="margin:0">Claude版から移すときは、Claude版の設定でコピーした内容をここに貼って「取り込む」を押してください。</p>
    <label class="f">データ</label><textarea id="s_data">${esc(JSON.stringify(S))}</textarea>
    <div class="btns" style="margin-top:10px"><button class="btn g" data-act="copy">コピー</button><button class="btn g" data-act="import">取り込む</button></div></div>`;
};

/* ---------- 操作 ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, t = todayStr();
  if (a === 'tab') { e.preventDefault(); tab = el.dataset.t; LS.set('ml.tab', tab); delArm = null; render(); scrollTo(0, 0); if (tab === 'photo') loadPhotos(); if (tab === 'home') loadFood(false); return; }
  if (a === 'set') { const f = el.dataset.f, v = Number(el.dataset.v), d = dayRec(t); d[f] = (d[f] === v && f !== 'sleep') ? null : v; if (d[f] === null) delete d[f]; persist(); render(); return; }
  if (a === 'food') { loadFood(true); return; }
  if (a === 'mprev' || a === 'mnext') { const dt = new Date(+viewMonth.slice(0, 4), +viewMonth.slice(5, 7) - 1 + (a === 'mnext' ? 1 : -1), 1); viewMonth = fmt(dt).slice(0, 7); render(); if (viewMonth + '-01' < (FOOD.from || '9')) loadFood(true); return; }
  if (a === 'pick') { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.onchange = () => { const f = inp.files[0]; if (!f) return; pickBlob = f; if (pickUrl) URL.revokeObjectURL(pickUrl); pickUrl = URL.createObjectURL(f); const k = $('pk') && $('pk').value, m = $('pm') && $('pm').value; render(); if (k) $('pk').value = k; if (m) $('pm').value = m; }; inp.click(); return; }
  if (a === 'upload') { if (!upBusy) doUpload(); return; }
  if (a === 'delphoto') {
    const id = el.dataset.id; if (delArm !== id) { delArm = id; render(); return; }
    delArm = null; API.post({ action: 'deletePhoto', id: id }).then(() => { PHOTOS = PHOTOS.filter(p => p.id !== id); LS.set('ml.photos', PHOTOS); render(); toast('削除しました'); }).catch(err => toast('削除できませんでした：' + err.message)); return;
  }
  if (a === 'conn') {
    D.url = $('c_url').value.trim(); D.token = $('c_tok').value.trim(); LS.set('ml.dev', D);
    API.get('ping').then(() => { toast('接続できました'); pull(); loadFood(true); }).catch(err => { pill('bad', '接続エラー'); toast('接続できません：' + err.message, 3500); }); return;
  }
  if (a === 'saveconf') {
    const s = S.settings, fb = num($('s_fb').value), inc = num($('s_in').value), lr = num($('s_lr').value), fr = num($('s_fr').value);
    if (fb != null) s.fixedBudget = fb; s.income = inc || 0; if (lr != null) s.lifeRate = lr; if (fr != null) s.foodRate = fr;
    const ms = $('s_meals').value.split('\n').map(x => x.trim()).filter(Boolean); if (ms.length) s.meals = ms;
    const ls = $('s_list').value.split('\n').map(x => { const i = x.lastIndexOf(','); if (i < 0) return null; const nm = x.slice(0, i).trim(), c = num(x.slice(i + 1)); return nm && c != null ? [nm, c] : null; }).filter(Boolean); if (ls.length) S.list = ls;
    s.shop = $('s_shop').value; persist(); render(); toast('保存しました'); return;
  }
  if (a === 'copy') { const ta = $('s_data'); ta.select(); try { navigator.clipboard.writeText(ta.value).then(() => toast('コピーしました'), () => toast('選択した内容を手動でコピーしてください')); } catch (err) { toast('選択した内容を手動でコピーしてください'); } return; }
  if (a === 'import') { try { const o = JSON.parse($('s_data').value); if (!o || typeof o !== 'object') throw 0; S = normalize(o); persist(); render(); toast('取り込みました'); } catch (err) { toast('取り込めませんでした。形式を確認してください', 3000); } return; }
});
document.addEventListener('change', e => {
  const el = e.target, t = todayStr();
  if (el.dataset.field === 'sleep') { const d = dayRec(t), v = num(el.value); if (v == null) delete d.sleep; else d.sleep = Math.max(0, Math.min(14, v)); persist(); render(); return; }
  if (el.dataset.field === 'weight') { const d = dayRec(t), v = num(el.value); if (v == null) delete d.weight; else d.weight = Math.round(v * 10) / 10; persist(); render(); return; }
  if (el.dataset.act === 'meal') { const d = dayRec(t), arr = d.meals || [], i = Number(el.dataset.i), ix = arr.indexOf(i); if (el.checked && ix < 0) arr.push(i); if (!el.checked && ix >= 0) arr.splice(ix, 1); d.meals = arr; persist(); return; }
  if (el.dataset.act === 'shop') { const wk = weekKey(), cur = ((S.shopChk || {})[wk] || []).slice(), i = Number(el.dataset.i), ix = cur.indexOf(i); if (el.checked && ix < 0) cur.push(i); if (!el.checked && ix >= 0) cur.splice(ix, 1); S.shopChk = {}; S.shopChk[wk] = cur; persist(); return; }
});

/* 日付が変わったら次の日へ */
let lastDay = todayStr();
function dayCheck() { const t = todayStr(); if (t === lastDay) return; const was = monthOf(lastDay); lastDay = t; if (viewMonth === was) viewMonth = monthOf(t); renderSoft(); }
setInterval(dayCheck, 30000);
document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(saveTimer); push(); return; } dayCheck(); pull(); loadFood(false); });

/* ---------- 起動 ---------- */
render(); syncPill(); pull(); loadFood(true); if (tab === 'photo') loadPhotos();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})();
