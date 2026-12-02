// SpotScr cloud scanner: Bybit 1h, пробой 20, BTC-бык, зелёные выходы. Алерты в TG.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TG_TOKEN = process.env.TG_TOKEN || '9111785505:AAE-UO8eTMHSBe7GKmJZeupi7ahMdWaCJKs';
const TG_CHAT = process.env.TG_CHAT || '960378369';
const API = 'https://api.bybit.com';
const STATE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'state.json');

const CFG = {
  tf: '60',
  // ЗАМОРОЖЕНЫЙ список монет. Менять только осознанно, вместе с перепроверкой в лаборатории.
  coins: ['SENTUSDT','PNUTUSDT','XANUSDT','BLENDUSDT','ROBOUSDT','TRUMPUSDT','CAPUSDT','WLFIUSDT','BASEDUSDT','VANAUSDT','DBRUSDT','ICNTUSDT','NIGHTUSDT','PYBOBUSDT'],
  stopAtr: 1.25,
  trailAtr: 5.25,
  hold: 48,
  riskPct: 0.25,
  bullOnly: true,
  maxPos: 6,
  feePct: 0.1
};

let state = { pos: [], last: '', started: false };
try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))); } catch (e) {}
if (!Array.isArray(state.pos)) state.pos = [];

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function gj(url, tries = 3) {
  for (let a = 0; a < tries; a++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' } });
      if (r.status === 429 || r.status === 403) { await sleep(1200 * (a + 1)); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.retCode !== 0) throw new Error(j.retMsg);
      return j.result;
    } catch (e) { if (a === tries - 1) throw e; await sleep(900 * (a + 1)); }
  }
}
async function klineClosed(sym, limit) {
  const r = await gj(API + '/v5/market/kline?category=spot&symbol=' + sym + '&interval=' + CFG.tf + '&limit=' + limit);
  const cs = r.list.map(a => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4] })).reverse();
  return cs.slice(0, -1); // только закрытые свечи
}
function atr(cs, i) {
  let s = 0, n = 0;
  for (let k = Math.max(1, i - 13); k <= i; k++) {
    s += Math.max(cs[k].h - cs[k].l, Math.abs(cs[k].h - cs[k - 1].c), Math.abs(cs[k].l - cs[k - 1].c)); n++;
  }
  return n ? s / n : 0;
}
function emaLast(cl, n) { const k = 2 / (n + 1); let e = cl[0]; for (let i = 1; i < cl.length; i++) e = cl[i] * k + e * (1 - k); return e; }
async function btcBull() {
  const cs = await klineClosed('BTCUSDT', 300);
  const cl = cs.map(c => c.c);
  const e5 = emaLast(cl, 50), e2 = emaLast(cl, 200);
  return cl[cl.length - 1] > e5 && e5 > e2;
}
function signal(cs) {
  const i = cs.length - 1;
  if (i < 40) return null;
  let hh = -Infinity;
  for (let k = i - 20; k < i; k++) if (cs[k].h > hh) hh = cs[k].h;
  const A = atr(cs, i);
  if (!(A > 0) || !(cs[i].c > hh)) return null;
  const entry = cs[i].c, stop = entry - CFG.stopAtr * A, risk = entry - stop;
  if (!(risk > 0)) return null;
  return { entry, stop, risk, A, t: cs[i].t };
}
function stepPos(p, cs) {
  const entry = p.entry, risk = p.risk, A = p.A;
  let exit = null;
  for (const c of cs) {
    if (c.t <= p.lastT) continue;
    p.bars++;
    if (c.l <= p.stop) { exit = { price: p.stop, kind: (p.stop > p.stop0 + 1e-9 ? 'трейл' : 'стоп'), t: c.t }; p.lastT = c.t; break; }
    if (c.h > p.peak) p.peak = c.h;
    if ((p.peak - entry) / risk >= 1) p.stop = Math.max(p.stop, p.peak - CFG.trailAtr * A);
    if (p.bars >= CFG.hold) { exit = { price: c.c, kind: 'время', t: c.t }; p.lastT = c.t; break; }
    p.lastT = c.t;
  }
  if (exit) {
    const costR = (CFG.feePct * 2 / 100) * entry / risk;
    exit.r = (exit.price - entry) / risk - costR;
    exit.bars = p.bars;
  }
  return exit;
}
const fP = v => v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(4) : v.toFixed(6);
async function tg(text) {
  try {
    const r = await fetch('https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true })
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) console.log('TG fail:', j.description);
  } catch (e) { console.log('TG err:', e.message); }
}
async function main() {
  const bull = CFG.bullOnly ? await btcBull() : true;
  const cache = {};
  const candles = async (sym, limit) => { if (!cache[sym]) cache[sym] = await klineClosed(sym, limit || 150); return cache[sym]; };
  const events = [];

  for (const p of state.pos.slice()) {
    try {
      const cs = await candles(p.sym, 200);
      const exit = stepPos(p, cs);
      if (exit) {
        state.pos = state.pos.filter(x => x.sym !== p.sym || x.tEntry !== p.tEntry);
        events.push('🔴 ВЫХОД <b>' + p.sym + '</b> · ' + exit.kind + '\nвход ' + fP(p.entry) + ' → выход ' + fP(exit.price) + '\nR ' + (exit.r >= 0 ? '+' : '') + exit.r.toFixed(2) + ' · свечей ' + exit.bars + '\nоткрытых осталось ' + state.pos.length);
      }
    } catch (e) { console.log('pos err', p.sym, e.message); }
  }

  if (bull) {
    for (const sym of CFG.coins) {
      if (state.pos.length >= CFG.maxPos) break;
      if (state.pos.some(p => p.sym === sym)) continue;
      try {
        const cs = await candles(sym);
        const s = signal(cs);
        if (!s) continue;
        state.pos.push({ sym, entry: s.entry, stop: s.stop, stop0: s.stop, risk: s.risk, A: s.A, peak: s.entry, bars: 0, lastT: s.t, tEntry: s.t });
        events.push('🟢 ВХОД <b>' + sym + '</b>\nцена ' + fP(s.entry) + '\nстоп ' + fP(s.stop) + ' (−' + (s.risk / s.entry * 100).toFixed(2) + '%)\nриск ' + CFG.riskPct + '% · держим ≤' + CFG.hold + ' св · трейл ' + CFG.trailAtr + ' ATR\nпозиций ' + state.pos.length + '/' + CFG.maxPos);
      } catch (e) { console.log('sig err', sym, e.message); }
    }
  } else {
    console.log('BTC не в быке — новые входы запрещены, только ведём открытые.');
  }

  if (!state.started) {
    state.started = true;
    events.unshift('☁️ SpotScr cloud онлайн.\nмонет ' + CFG.coins.length + ' · ТФ 1ч · бык-фильтр ' + (bull ? 'да' : 'нет') + '\nстоп ' + CFG.stopAtr + ' ATR · трейл ' + CFG.trailAtr + ' ATR · держим ' + CFG.hold + ' св\nБуду писать только входы и выходы.');
  }
  for (const t of events) await tg(t);

  state.last = new Date().toISOString();
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1));
  console.log('done. bull=' + bull + ' pos=' + state.pos.length + ' events=' + events.length);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
