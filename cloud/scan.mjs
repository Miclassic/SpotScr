// SpotScr cloud v70 — схема B: ордера в Walt в один тап, размер $60.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const TG_TOKEN = process.env.TG_TOKEN || '9111785505:AAE-UO8eTMHSBe7GKmJZeupi7ahMdWaCJKs';
const TG_CHAT = process.env.TG_CHAT || '960378369';
const UA = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', Accept: 'application/json' };
const STATE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'state.json');
const CFG = { sizeUsd: 60, maxPos: 6, stopAtr: 1.25, trailAtr: 5.25, hold: 48, coolH: 2,
offerTtlMin: 90, sellWinH: 6, beatH: 1, feePct: 0.1,
minTurnCrypto: 300000, minTurnStock: 100000,
bleedDays: 10, bleedSlope: 2, bleedFrac: 0.7, watchAtr: 2.5, readyAtr: 1, watchCoolH: 6 };
const WALT_CRYPTO = ['GRAM','BTC','XAUT','ETH','TRX','SOL','LIT','ADI','TAC','MON','XRP','XLM','DOGE','NOT','LTC','DOGS','PEPE','HYPE','HMSTR','PUMP','EVAA','SHIB','SUI','ADA','TRUMP','MAJOR','ZEC','XMR','CATI','ONDO','PI','LINK','WLD','FLR','BCH','POL','NEAR','WLFI','HBAR','BABYDOGE','AVAX','ARB','UNI','FF','ZRO','MANTRA','APT','FET','SATS','AAVE','JTO','DOT','ASTER','INJ','LDO','ICP','MNT','TAO','ATOM','BONK','FLOKI','RENDER','ETC','MOVE','BTT','KAS','DASH','USDT','BNB','QNT','JST','SKY','MORPHO','ALGO','JUP','XDC','STX','ETHFI','FIL','PYTH','RAY','TIA','SEI','PENGU','CRV','SPX','XTZ','VIRTUAL','PENDLE','BEAM','COMP','IMX','RUNE','GRT','KAITO','NFT','CFX','OP','ZBCN','IOTA','JASMY','AR','WIF','ENS','THETA','TWT','BAT','CVX','AXS','MANA','NEO','EIGEN','A','SAND','CHZ','GLM','GMX','GRASS','1INCH','ZK','RSR','DEEP','GALA','QTUM','ATH','EGLD','ZRX','SAFE','GAS','LPT','W','DYDX','YFI','ORDI','APE','MINA','SNX','ZETA','KSM','SUSHI','T','VELO','TURBO','ASTR','BIO','ENJ','ACH','BOME','SSV','CELO','ONT','MEME','SC','ID','MOG','KAVA','RPL','PNUT','BERA','LSK','MEW','MASK','PHA','FLOW','ME','FRAX','IOST','UMA','NEIRO','YGG','ZIL','SKL','ILV','ARKM','WOO','GMT','WAXP','ONE','AEVO','AIXBT','BIGTIME','ANIME','BLUR','CORE','BICO','TNSR','X','LOOP','BAL','ACT','STORJ','SCR'];
const WALT_STOCKS = ['NVDA','AAPL','TSLA','GOOGL','SPCX','AMD','MSFT','INTC','KO','NFLX','MSTR','MRVL','AMZN','CRCL','MCD','TON','HOOD','AVGO','ORCL','COIN','PFE','GME','LLY','IBM','APP','CVX','CSCO','XOM','JNJ','UNH','NVO','DFDV','JPM','CRM','V','GS','PG','PEP','ABBV','CRWD','BAC','AMBR','MRK','CMCSA','ACN','DHR','ABT','PM','AZN','TMO','LIN','HON','OPEN','MDT','BSP','SKHY','ANT','BMNR','BTBT','STRC','BTGO','TSM','SNDK'];
let state = { pos: [], journal: [], offers: [], cool: {}, watchAlert: {}, tgOffset: 0, lastBeat: 0, started: false, src: '', last: '' };
try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))); } catch (e) {}
['pos','journal','offers'].forEach(k => { if (!Array.isArray(state[k])) state[k] = []; });
['cool','watchAlert'].forEach(k => { if (!state[k] || typeof state[k] !== 'object') state[k] = {}; });
class Down extends Error { constructor(m) { super(m); this.down = true; } }
let dead = new Set(), usedSrc = '', BTC = null;
async function fetchJ(url, ms = 9000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (r.status === 429 || r.status === 403 || r.status === 451 || r.status >= 500) throw new Down('HTTP ' + r.status);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}
async function tgApi(method, body) {
  try {
    const r = await fetch('https://api.telegram.org/bot' + TG_TOKEN + '/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json().catch(() => ({}));
  } catch (e) { console.log('TG err', method, e.message); return {}; }
}
async function tg(text, kb) {
  const body = { chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (kb) body.reply_markup = { inline_keyboard: kb };
  const j = await tgApi('sendMessage', body);
  if (!j.ok) console.log('TG fail:', j.description);
  return j.result || null;
}
async function tgEdit(mid, text) { await tgApi('editMessageText', { chat_id: TG_CHAT, message_id: mid, text, parse_mode: 'HTML', disable_web_page_preview: true }); }
const fP = v => v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(4) : v.toFixed(6);
const K = (t, o, h, l, c, v, q) => ({ t: +t, o: +o, h: +h, l: +l, c: +c, v: +v || 0, q: +q || 0 });
async function fromBybit(sym, limit) { let err = null; for (const h of ['https://api.bybit.com', 'https://api.bytick.com']) { try { const j = await fetchJ(h + '/v5/market/kline?category=spot&symbol=' + sym + '&interval=60&limit=' + limit); if (j.retCode !== 0) throw new Error(j.retMsg); return j.result.list.map(a => K(a[0], a[1], a[2], a[3], a[4], a[5], a[6])).reverse().slice(0, -1); } catch (e) { err = e; } } throw err || new Error('bybit'); }
async function fromBinance(sym, limit) { let err = null; for (const h of ['https://api.binance.com', 'https://data-api.binance.vision']) { try { const j = await fetchJ(h + '/api/v3/klines?symbol=' + sym + '&interval=1h&limit=' + limit); return j.map(a => K(a[0], a[1], a[2], a[3], a[4], a[5], a[7])).slice(0, -1); } catch (e) { err = e; } } throw err || new Error('binance'); }
async function fromMexc(sym, limit) { const j = await fetchJ('https://api.mexc.com/api/v3/klines?symbol=' + sym + '&interval=60m&limit=' + limit); return j.map(a => K(a[0], a[1], a[2], a[3], a[4], a[5], a[7])).slice(0, -1); }
async function fromCC(sym, limit) { const j = await fetchJ('https://min-api.cryptocompare.com/data/v2/histohour?fsym=' + sym.replace(/USDT$/, '') + '&tsym=USD&limit=' + limit); if (j.Response !== 'Success' || !j.Data || !Array.isArray(j.Data.Data)) throw new Error('cc пусто'); return j.Data.Data.filter(a => a.close > 0).map(a => K(a.time * 1000, a.open, a.high, a.low, a.close, a.volumefrom, a.volumeto)).slice(0, -1); }
const FROM = { bybit: fromBybit, binance: fromBinance, mexc: fromMexc, cc: fromCC };
async function klineClosed(sym, limit) { let lastErr = null; for (const s of Object.keys(FROM)) { if (dead.has(s)) continue; try { const cs = await FROM[s](sym, limit); if (!cs || cs.length < 40) throw new Error('короткая'); usedSrc = s; return cs; } catch (e) { if (e.down || /fetch failed|ETIMEDOUT|ECONNRESET|abort|network/i.test(e.message || '')) dead.add(s); lastErr = e; } } throw lastErr || new Error('нет источника ' + sym); }
async function priceOf(sym) {
  try { const j = await fetchJ('https://api.bybit.com/v5/market/tickers?category=spot&symbol=' + sym); return +j.result.list[0].lastPrice; } catch (e) {}
  try { const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=' + sym); return +j.lastPrice; } catch (e) {}
  try { const j = await fetchJ('https://api.mexc.com/api/v3/ticker/24hr?symbol=' + sym); return +j.lastPrice; } catch (e) {}
  return null;
}
async function universe() {
  const bybit = new Map(), binance = new Map();
  try { const j = await fetchJ('https://api.bybit.com/v5/market/tickers?category=spot'); j.list.forEach(t => bybit.set(t.symbol, +t.turnover24h)); } catch (e) {}
  try { const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr'); j.forEach(t => binance.set(t.symbol, +t.quoteVolume)); } catch (e) {}
  const out = [];
  const push = (base, kind) => {
    const cands = kind === 'stock' ? [base + 'xUSDT', base + 'XUSDT'] : [base + 'USDT'];
    for (const s of cands) {
      const turn = Math.max(bybit.get(s) || 0, binance.get(s) || 0);
      const floor = kind === 'stock' ? CFG.minTurnStock : CFG.minTurnCrypto;
      if (turn >= floor) { out.push({ sym: s, base, kind, turn }); return; }
    }
  };
  WALT_STOCKS.forEach(b => push(b, 'stock'));
  WALT_CRYPTO.forEach(b => push(b, 'crypto'));
  out.sort((a, b) => b.turn - a.turn);
  return out.slice(0, 80);
}
function atr(cs, i) { let s = 0, n = 0; for (let k = Math.max(1, i - 13); k <= i; k++) { s += Math.max(cs[k].h - cs[k].l, Math.abs(cs[k].h - cs[k - 1].c), Math.abs(cs[k].l - cs[k - 1].c)); n++; } return n ? s / n : 0; }
function emaArr(cl, n) { const k = 2 / (n + 1), o = new Array(cl.length); let e = cl[0]; for (let i = 0; i < cl.length; i++) { e = i ? cl[i] * k + e * (1 - k) : cl[0]; o[i] = e; } return o; }
function coinBull(cs) { if (!cs || cs.length < 210) return false; const cl = cs.map(c => c.c), e5 = emaArr(cl, 50), e2 = emaArr(cl, 200), i = cl.length - 1; return cl[i] > e5[i] && e5[i] > e2[i]; }
function bleed(cs) { const n = cs.length; if (n < 250) return false; const cl = cs.map(c => c.c), e2 = emaArr(cl, 200), i = n - 1, look = CFG.bleedDays * 24; if (i < look + 210) return false; const slope = (e2[i] / e2[i - look] - 1) * 100; let below = 0; for (let j = i - look + 1; j <= i; j++) if (cl[j] < e2[j]) below++; return slope <= -CFG.bleedSlope || below / look >= CFG.bleedFrac; }
function don(cs) { const i = cs.length - 1; let hh = -Infinity; for (let k = i - 20; k < i; k++) if (cs[k].h > hh) hh = cs[k].h; return { hh, A: atr(cs, i), price: cs[i].c }; }
function stepPos(p, cs) {
  const entry = p.entry, risk = p.risk, A = p.A; let exit = null;
  for (const c of cs) {
    if (c.t <= p.lastT) continue;
    p.bars++;
    if (c.o <= p.stop) { exit = { price: c.o, kind: p.stop > p.stop0 + 1e-9 ? 'трейл' : 'стоп', t: c.t }; p.lastT = c.t; break; }
    if (c.l <= p.stop) { exit = { price: p.stop, kind: p.stop > p.stop0 + 1e-9 ? 'трейл' : 'стоп', t: c.t }; p.lastT = c.t; break; }
    if (c.h > p.peak) p.peak = c.h;
    if ((p.peak - entry) / risk >= 1) p.stop = Math.max(p.stop, p.peak - CFG.trailAtr * A);
    if (p.bars >= CFG.hold) { exit = { price: c.c, kind: 'время', t: c.t }; p.lastT = c.t; break; }
    p.lastT = c.t;
  }
  if (exit) { exit.r = (exit.price - entry) / risk - (CFG.feePct * 2 / 100) * entry / risk; exit.bars = p.bars; }
  return exit;
}
async function btcPrice() {
  const tries = [
    async () => { const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT'); return { p: +j.lastPrice, c: +j.priceChangePercent, s: 'binance' }; },
    async () => { const j = await fetchJ('https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT'); const t = j.result.list[0]; return { p: +t.lastPrice, c: +t.price24hPcnt * 100, s: 'bybit' }; }
  ];
  for (const f of tries) { try { const r = await f(); if (r.p > 0) { BTC = r; return r; } } catch (e) {} }
  return BTC;
}
const btcLine = () => BTC ? '₿ BTC $' + (BTC.p >= 1000 ? BTC.p.toFixed(0) : BTC.p.toFixed(2)) + ' (' + (BTC.c >= 0 ? '+' : '') + BTC.c.toFixed(2) + '% 24ч) · ' + BTC.s : '₿ BTC н/д';
function posLines() {
  const live = state.pos.filter(p => p.status === 'live' || p.status === 'sell');
  if (!live.length) return 'Открытых позиций Walt: нет.';
  return 'Открыто ' + live.length + '/' + CFG.maxPos + ':\n' + live.map(p => {
    const last = p.lastPx || p.entry, r = (last - p.entry) / p.risk;
    const dS = (last - p.stop) / last * 100, act = p.entry + p.risk, dA = (act - last) / last * 100;
    return '• ' + p.sym + ' $' + (p.usd || CFG.sizeUsd) + ' ' + (r >= 0 ? '+' : '') + r.toFixed(2) + 'R · цена ' + fP(last) + ' · до стопа −' + Math.abs(dS).toFixed(2) + '% · до трейла ' + (dA >= 0 ? '+' : '') + dA.toFixed(2) + '% · ' + p.bars + '/' + CFG.hold + ' св' + (p.status === 'sell' ? ' · ЖДЁТ ПРОДАЖУ' : '');
  }).join('\n');
}
function closePos(p, price, kind, note) {
  const r = (price - p.entry) / p.risk - (CFG.feePct * 2 / 100) * p.entry / p.risk;
  const pnl = (p.qty || CFG.sizeUsd / p.entry) * (price - p.entry);
  state.journal.push({ sym: p.sym, tE: p.tEntry, tX: Date.now(), e: p.entry, x: price, r: +r.toFixed(4), kind, bars: p.bars, usd: +pnl.toFixed(2), src: p.src || 'walt', note: note || '' });
  if (state.journal.length > 600) state.journal = state.journal.slice(-600);
  state.pos = state.pos.filter(x => x !== p);
  state.cool[p.sym] = Date.now();
  return { r, pnl };
}
async function pollCallbacks() {
  const j = await tgApi('getUpdates', { offset: state.tgOffset, limit: 100, timeout: 0, allowed_updates: ['callback_query'] });
  if (!j.ok || !Array.isArray(j.result)) return;
  for (const u of j.result) {
    state.tgOffset = u.update_id + 1;
    const cq = u.callback_query; if (!cq) continue;
    await tgApi('answerCallbackQuery', { callback_query_id: cq.id });
    const data = String(cq.data || ''), mid = cq.message && cq.message.message_id;
    const id = data.split(':')[1];
    if (data.startsWith('bok:')) {
      const o = state.offers.find(x => x.id === id && x.status === 'open');
      if (!o) { if (mid) await tgEdit(mid, '⌛ Оффер уже неактуален.'); continue; }
      const px = await priceOf(o.sym) || o.entry;
      const cs = await klineClosed(o.sym, 240).catch(() => null);
      const A = cs ? atr(cs, cs.length - 1) : o.A;
      const stop = px - CFG.stopAtr * A, risk = px - stop;
      o.status = 'taken';
      state.pos.push({ sym: o.sym, base: o.base, kind: o.kind, src: 'walt', status: 'live', usd: CFG.sizeUsd, qty: CFG.sizeUsd / px, entry: px, stop, stop0: stop, risk, A, peak: px, bars: 0, lastT: cs ? cs[cs.length - 1].t : 0, tEntry: Date.now(), lastPx: px });
      if (mid) await tgEdit(mid, '✅ Принято: куплено по ≈' + fP(px) + '. Позиция на сопровождении: стоп ' + fP(stop) + ', трейл ' + CFG.trailAtr + '×ATR после +1R, время ' + CFG.hold + ' св. При выходе пришлю кнопку «Продал».');
    } else if (data.startsWith('bno:')) {
      const o = state.offers.find(x => x.id === id && x.status === 'open');
      if (o) o.status = 'skip';
      if (mid) await tgEdit(mid, '✖ Пропущено пользователем.');
    } else if (data.startsWith('sold:')) {
      const p = state.pos.find(x => x.id === id && x.status === 'sell');
      if (!p) { if (mid) await tgEdit(mid, '✅ Уже записано.'); continue; }
      const px = await priceOf(p.sym) || p.sellAt;
      const res = closePos(p, px, p.sellKind, 'подтверждено кнопкой');
      if (mid) await tgEdit(mid, '✅ Продано по ≈' + fP(px) + '\nR ' + (res.r >= 0 ? '+' : '') + res.r.toFixed(2) + ' · P&L ≈ ' + (res.pnl >= 0 ? '+' : '') + res.pnl.toFixed(2) + '$\nЗаписано в журнал.');
    }
  }
}
async function managePositions() {
  const events = [];
  for (const p of state.pos.slice()) {
    try {
      const cs = await klineClosed(p.sym, 220);
      p.lastPx = cs[cs.length - 1].c;
      if (p.status === 'live') {
        const exit = stepPos(p, cs);
        if (exit) {
          if ((p.src || 'walt') === 'walt') {
            p.status = 'sell'; p.sellAt = exit.price; p.sellKind = exit.kind; p.sellT = Date.now(); p.id = p.id || ('p' + Date.now().toString(36));
            const m = await tg(btcLine() + '\n🔴 ПРОДАЖА <b>' + p.sym + '</b> · ' + exit.kind + '\nсигнал ' + fP(exit.price) + ' · текущая ' + fP(p.lastPx) + '\nR на сигнале ' + (exit.r >= 0 ? '+' : '') + exit.r.toFixed(2) + '\nПродай всё в Walt и нажми кнопку.', [[{ text: '✅ Продал по рынку', callback_data: 'sold:' + p.id }], [{ text: '👛 Открыть Walt', url: 'https://t.me/wallet' }]]);
            if (m) p.sellMsg = m.message_id;
            events.push('sell:' + p.sym);
          } else {
            const res = closePos(p, exit.price, exit.kind, 'бумага');
            events.push('🔴 ВЫХОД (бумага) ' + p.sym + ' ' + exit.kind + ' ' + (res.r >= 0 ? '+' : '') + res.r.toFixed(2) + 'R');
          }
        }
      } else if (p.status === 'sell') {
        if (Date.now() - (p.sellT || 0) > CFG.sellWinH * 3600e3) {
          const res = closePos(p, p.sellAt, p.sellKind, 'нет подтверждения — записано по сигналу');
          if (p.sellMsg) await tgEdit(p.sellMsg, '⚠ Подтверждения не было ' + CFG.sellWinH + 'ч. Записано по цене сигнала ' + fP(p.sellAt) + ': R ' + (res.r >= 0 ? '+' : '') + res.r.toFixed(2) + '.');
          events.push('auto-close:' + p.sym);
        }
      }
    } catch (e) { console.log('pos err', p.sym, e.message); }
  }
  return events;
}
async function expireOffers() {
  const now = Date.now();
  for (const o of state.offers) {
    if (o.status === 'open' && now - o.t > CFG.offerTtlMin * 60e3) {
      o.status = 'expired';
      if (o.msgId) await tgEdit(o.msgId, '⌛ Оффер протух (' + CFG.offerTtlMin + ' мин): пробой устарел, новый сигнал придёт отдельно.');
    }
  }
  state.offers = state.offers.filter(o => o.status === 'open' || now - o.t < 24 * 3600e3);
}
async function scanSignals(uni) {
  const cache = {};
  const candles = async sym => { if (!cache[sym]) cache[sym] = await klineClosed(sym, 300); return cache[sym]; };
  const events = []; const watch = []; let checked = 0, gated = 0;
  const now = Date.now();
  for (const u of uni) {
    if (state.pos.some(p => p.sym === u.sym)) continue;
    if (state.offers.some(o => o.sym === u.sym && o.status === 'open')) continue;
    try {
      const cs = await candles(u.sym); checked++;
      const own = coinBull(cs), bl = bleed(cs), d = don(cs);
      if (d.A > 0) {
        const dA = (d.hh - d.price) / d.A, dP = (d.hh - d.price) / d.price * 100;
        if (own && !bl && dA <= CFG.watchAtr && dA > -1) watch.push({ sym: u.sym, base: u.base, kind: u.kind, dA, dP, hh: d.hh, ready: dA <= CFG.readyAtr });
        if (own && !bl && dA <= CFG.readyAtr && dA > -0.2 && (!state.watchAlert[u.sym] || now - state.watchAlert[u.sym] > CFG.watchCoolH * 3600e3)) {
          state.watchAlert[u.sym] = now;
          events.push('🎯 ГОТОВ К ПРОБОЮ <b>' + u.sym + '</b>\nдо входа ' + dA.toFixed(1) + ' ATR / ' + dP.toFixed(1) + '% · вход ' + fP(d.hh) + ' · свой тренд ✔');
        }
      }
      if (state.pos.length + state.offers.filter(o => o.status === 'open').length >= CFG.maxPos) continue;
      if (!own || bl) { gated++; continue; }
      if (state.cool[u.sym] && now - state.cool[u.sym] < CFG.coolH * 3600e3) continue;
      if (!(d.A > 0) || !(d.price > d.hh)) continue;
      const entry = d.price, stop = entry - CFG.stopAtr * d.A, risk = entry - stop;
      if (!(risk > 0)) continue;
      const qty = CFG.sizeUsd / entry;
      const id = 'o' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36);
      const o = { id, sym: u.sym, base: u.base, kind: u.kind, entry, stop, risk, A: d.A, qty, t: now, status: 'open', msgId: null };
      const m = await tg(btcLine() + '\n🟢 ОРДЕР → WALT · <b>' + u.base + '</b> (' + (u.kind === 'stock' ? 'акция x' : 'крипто') + ')\nПокупка market ≈ ' + fP(entry) + '\nСумма <b>$' + CFG.sizeUsd + '</b> · кол-во ≈ ' + qty.toPrecision(4) + '\nСтоп ' + fP(stop) + ' (−' + (risk / entry * 100).toFixed(2) + '%) · риск ≈ $' + (CFG.sizeUsd * risk / entry).toFixed(1) + '\nТрейл ' + CFG.trailAtr + '×ATR после +1R · время ' + CFG.hold + ' св\nКупи в Walt и нажми «Купил» — возьму на сопровождение.',
        [[{ text: '✅ Купил в Walt', callback_data: 'bok:' + id }, { text: '✖ Пропустить', callback_data: 'bno:' + id }], [{ text: '👛 Открыть Walt', url: 'https://t.me/wallet' }]]);
      if (m) { o.msgId = m.message_id; state.offers.push(o); events.push('offer:' + u.sym); }
    } catch (e) { console.log('sig err', u.sym, e.message); }
  }
  watch.sort((a, b) => a.dA - b.dA);
  return { events, watch, checked, gated };
}
async function main() {
  await tgApi('deleteWebhook', { drop_pending_updates: false });
  await btcPrice();
  await pollCallbacks();
  const evPos = await managePositions();
  await expireOffers();
  let uni = []; try { uni = await universe(); } catch (e) { console.log('uni:', e.message); }
  const { events, watch, checked, gated } = await scanSignals(uni);
  const all = evPos.concat(events);
  for (const t of all) {
    if (t.startsWith('sell:') || t.startsWith('auto-close:') || t.startsWith('offer:') ) continue;
    await tg(btcLine() + '\n' + t + '\n\n' + posLines());
  }
  const now = Date.now();
  if (!state.lastBeat || now - state.lastBeat > CFG.beatH * 3600e3) {
    state.lastBeat = now;
    const openOff = state.offers.filter(o => o.status === 'open');
    await tg('🕐 SpotScr · часовой отчёт ' + new Date().toISOString().slice(11, 16) + ' UTC\n' + btcLine() + '\nвселенная Walt ' + uni.length + ' · проверено ' + checked + ' · вне тренда/сток ' + gated +
      '\nждут тапа: ' + (openOff.length ? openOff.map(o => o.base).join(', ') : 'нет') + '\n\n' + posLines() +
      '\n\nБлизкие к пробою:\n' + (watch.slice(0, 5).length ? watch.slice(0, 5).map(x => '• ' + x.sym + ' ' + x.dA.toFixed(1) + ' ATR / ' + x.dP.toFixed(1) + '% · вход ' + fP(x.hh) + ' · ' + (x.ready ? 'ГОТОВ ≤1 ATR' : 'подход')).join('\n') : 'нет') +
      '\n\nсобытий за прогон: ' + all.length + ' · журнал ' + state.journal.length + ' · размер сделки $' + CFG.sizeUsd);
  }
  if (!state.started) {
    state.started = true;
    await tg(btcLine() + '\n☁️ SpotScr cloud v70 онлайн (схема B).\nВселенная = активы Walt (крипта + акции x). Сигнал = пробой Дончиана-20 в своём тренде.\nОрдер приходит кнопками: «Купил» / «Пропустить» + ссылка на Walt. Размер $' + CFG.sizeUsd + '.\nВыходы веду сам: стоп ' + CFG.stopAtr + '×ATR, трейл ' + CFG.trailAtr + '×ATR после +1R, время ' + CFG.hold + ' св — присылаю кнопку «Продал».');
  }
  state.last = new Date().toISOString(); state.src = usedSrc;
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1));
  console.log('done src=' + usedSrc + ' pos=' + state.pos.length + ' offers=' + state.offers.filter(o => o.status === 'open').length + ' events=' + all.length);
}
main().catch(e => { console.error('FATAL', e); process.exitCode = 1; })
  .finally(() => { try { fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1)); } catch (e) {} });
