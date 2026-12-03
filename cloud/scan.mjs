// SpotScr cloud v73: схема B + фото графика + читаемые сообщения.
// Все строки короткие: перенос при копипасте не ломает синтаксис.
// Проверка перед пушем: node --check cloud/scan.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
const TG_TOKEN = process.env.TG_TOKEN || '9111785505:AAE-UO8eTMHSBe7GKmJZeupi7ahMdWaCJKs';
const TG_CHAT = process.env.TG_CHAT || '960378369';
const UA = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0 Safari/537.36', Accept: 'application/json' };
const STATE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'state.json');
const WALT_URL = 'https://t.me/wallet';
const CFG = { sizeUsd: 60, maxPos: 6, stopAtr: 1.25, trailAtr: 5.25, hold: 48, coolH: 2,
offerTtlMin: 90, sellWinH: 6, beatH: 1, feePct: 0.1, crashPct: -8,
minTurnCrypto: 300000, minTurnStock: 100000,
bleedDays: 10, bleedSlope: 2, bleedFrac: 0.7,
watchAtr: 2.5, readyAtr: 1, watchCoolH: 6 };
const WALT_CRYPTO = ['GRAM','BTC','XAUT','ETH','TRX','SOL','LIT','ADI','TAC','MON','XRP','XLM','DOGE','NOT','LTC','DOGS','PEPE','HYPE','HMSTR','PUMP','EVAA','SHIB','SUI','ADA','TRUMP','MAJOR','ZEC','XMR','CATI','ONDO','PI','LINK','WLD','FLR','BCH','POL','NEAR','WLFI','HBAR','BABYDOGE','AVAX','ARB','UNI','FF','ZRO','MANTRA','APT','FET','SATS','AAVE','JTO','DOT','ASTER','INJ','LDO','ICP','MNT','TAO','ATOM','BONK','FLOKI','RENDER','ETC','MOVE','BTT','KAS','DASH','USDT','BNB','QNT','JST','SKY','MORPHO','ALGO','JUP','XDC','STX','ETHFI','FIL','PYTH','RAY','TIA','SEI','PENGU','CRV','SPX','XTZ','VIRTUAL','PENDLE','BEAM','COMP','IMX','RUNE','GRT','KAITO','NFT','CFX','OP','ZBCN','IOTA','JASMY','AR','WIF','ENS','THETA','TWT','BAT','CVX','AXS','MANA','NEO','EIGEN','A','SAND','CHZ','GLM','GMX','GRASS','1INCH','ZK','RSR','DEEP','GALA','QTUM','ATH','EGLD','ZRX','SAFE','GAS','LPT','W','DYDX','YFI','ORDI','APE','MINA','SNX','ZETA','KSM','SUSHI','T','VELO','TURBO','ASTR','BIO','ENJ','ACH','BOME','SSV','CELO','ONT','MEME','SC','ID','MOG','KAVA','RPL','PNUT','BERA','LSK','MEW','MASK','PHA','FLOW','ME','FRAX','IOST','UMA','NEIRO','YGG','ZIL','SKL','ILV','ARKM','WOO','GMT','WAXP','ONE','AEVO','AIXBT','BIGTIME','ANIME','BLUR','CORE','BICO','TNSR','X','LOOP','BAL','ACT','STORJ','SCR'];
const WALT_STOCKS = ['NVDA','AAPL','TSLA','GOOGL','SPCX','AMD','MSFT','INTC','KO','NFLX','MSTR','MRVL','AMZN','CRCL','MCD','TON','HOOD','AVGO','ORCL','COIN','PFE','GME','LLY','IBM','APP','CVX','CSCO','XOM','JNJ','UNH','NVO','DFDV','JPM','CRM','V','GS','PG','PEP','ABBV','CRWD','BAC','AMBR','MRK','CMCSA','ACN','DHR','ABT','PM','AZN','TMO','LIN','HON','OPEN','MDT','BSP','SKHY','ANT','BMNR','BTBT','STRC','BTGO','TSM','SNDK'];
let state = { pos: [], journal: [], offers: [], cool: {}, watchAlert: {},
tgOffset: 0, lastBeat: 0, crashTold: 0, started: false, src: '', last: '' };
try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))); } catch (e) {}
['pos','journal','offers'].forEach(k => { if (!Array.isArray(state[k])) state[k] = []; });
['cool','watchAlert'].forEach(k => { if (!state[k] || typeof state[k] !== 'object') state[k] = {}; });
class Down extends Error { constructor(m) { super(m); this.down = true; } }
let dead = new Set(), usedSrc = '', BTC = null;
async function fetchJ(url, ms) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms || 9000) });
  if (r.status === 429 || r.status === 403 || r.status === 451) throw new Down('HTTP ' + r.status);
  if (r.status >= 500) throw new Down('HTTP ' + r.status);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}
async function tgApi(method, body) {
  const url = 'https://api.telegram.org/bot' + TG_TOKEN + '/' + method;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json().catch(() => ({}));
  } catch (e) { console.log('TG err', method, e.message); return {}; }
}
async function tg(text, kb) {
  const body = { chat_id: TG_CHAT, text: text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (kb) body.reply_markup = { inline_keyboard: kb };
  const j = await tgApi('sendMessage', body);
  if (!j.ok) console.log('TG fail:', j.description);
  return j.result || null;
}
async function tgEdit(mid, text) {
  await tgApi('editMessageText', { chat_id: TG_CHAT, message_id: mid, text: text, parse_mode: 'HTML', disable_web_page_preview: true });
}
/* ---------- вёрстка сообщений ---------- */
function padR(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
function padL(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
function kb(pairs) {
  let w = 0;
  for (const p of pairs) if (p[0].length > w) w = p[0].length;
  w += 1;
  let out = '';
  for (const p of pairs) out += padR(p[0], w) + p[1] + '\n';
  return '<pre>' + out.slice(0, -1) + '</pre>';
}
function shortB(x) { return (x.base || x.sym || '').replace(/USDT$/, ''); }
function btcHead() {
  if (!BTC) return '₿ BTC <code>н/д</code>';
  const p = BTC.p >= 1000 ? BTC.p.toFixed(0) : BTC.p.toFixed(2);
  const c = (BTC.c >= 0 ? '+' : '') + BTC.c.toFixed(1) + '%';
  return '₿ BTC <code>' + p + '   ' + c + ' 24ч</code>  ·  ' + BTC.s;
}
function posOneLine() {
  const live = state.pos.filter(p => p.status === 'live' || p.status === 'sell');
  if (!live.length) return '💼 Позиций нет';
  const parts = live.map(p => {
    const r = ((p.lastPx || p.entry) - p.entry) / p.risk;
    return shortB(p) + ' ' + (r >= 0 ? '+' : '') + r.toFixed(2) + 'R';
  });
  return '💼 Позиции ' + live.length + '/' + CFG.maxPos + ':  ' + parts.join('  ·  ');
}
function posBlock() {
  const live = state.pos.filter(p => p.status === 'live' || p.status === 'sell');
  if (!live.length) return '💼 <b>Позиции:</b>  нет открытых';
  const lines = live.map(p => {
    const last = p.lastPx || p.entry;
    const r = (last - p.entry) / p.risk;
    const dS = (last - p.stop) / last * 100;
    const dA = ((p.entry + p.risk) - last) / last * 100;
    let s = padR(shortB(p), 8);
    s += padL((r >= 0 ? '+' : '') + r.toFixed(2) + 'R', 7);
    s += '   стоп ' + padL(dS.toFixed(1) + '%', 6);
    s += '   трейл ' + padL((dA >= 0 ? '+' : '') + dA.toFixed(1) + '%', 6);
    s += '   ' + padL(p.bars + '/' + CFG.hold, 5);
    if (p.status === 'sell') s += '   ⚠ ЖДЁТ ПРОДАЖИ';
    return s;
  });
  return '💼 <b>Позиции ' + live.length + '/' + CFG.maxPos + ':</b>\n<pre>' + lines.join('\n') + '</pre>';
}
function watchBlock(w) {
  if (!w.length) return '🎯 <b>Близкие к пробою:</b>  нет';
  const lines = w.slice(0, 5).map(x => {
    let s = padR(shortB(x), 8);
    s += padL(x.dA.toFixed(1) + ' ATR', 9);
    s += ' / ' + padL(x.dP.toFixed(1) + '%', 6);
    s += '   ' + (x.ready ? 'ГОТОВ' : 'подход');
    return s;
  });
  return '🎯 <b>Близкие к пробою:</b>\n<pre>' + lines.join('\n') + '</pre>';
}
/* ---------- PNG без зависимостей ---------- */
const CRC_T = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(b) {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function pchunk(type, data) {
  const L = Buffer.alloc(4);
  L.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const C = Buffer.alloc(4);
  C.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([L, td, C]);
}
function pngEncode(w, h, pxb) {
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w, 0);
  ih.writeUInt32BE(h, 4);
  ih[8] = 8;
  ih[9] = 6;
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    pxb.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  const tail = pchunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, pchunk('IHDR', ih), pchunk('IDAT', idat), tail]);
}
function cvNew(w, h) {
  const b = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    b[i * 4] = 11; b[i * 4 + 1] = 16; b[i * 4 + 2] = 27; b[i * 4 + 3] = 255;
  }
  return { w: w, h: h, b: b };
}
function px(cv, x, y, c) {
  x |= 0; y |= 0;
  if (x < 0 || y < 0 || x >= cv.w || y >= cv.h) return;
  const i = (y * cv.w + x) * 4;
  cv.b[i] = c[0]; cv.b[i + 1] = c[1]; cv.b[i + 2] = c[2]; cv.b[i + 3] = 255;
}
function line(cv, x0, y0, x1, y1, c) {
  x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    px(cv, x0, y0, c);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
}
function dashH(cv, y, x0, x1, c) {
  for (let x = x0; x < x1; x += 7) line(cv, x, y, Math.min(x + 4, x1), y, c);
}
function rect(cv, x0, y0, x1, y1, c) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) px(cv, x, y, c);
}
const F = {
'0': ['01110','10001','10011','10101','11001','10001','01110'],
'1': ['00100','01100','00100','00100','00100','00100','01110'],
'2': ['01110','10001','00001','00010','00100','01000','11111'],
'3': ['11111','00010','00100','00010','00001','10001','01110'],
'4': ['00010','00110','01010','10010','11111','00010','00010'],
'5': ['11111','10000','11110','00001','00001','10001','01110'],
'6': ['00110','01000','10000','11110','10001','10001','01110'],
'7': ['11111','00001','00010','00100','01000','01000','01000'],
'8': ['01110','10001','10001','01110','10001','10001','01110'],
'9': ['01110','10001','10001','01111','00001','00010','01100'],
'.': ['00000','00000','00000','00000','00000','01100','01100'],
'-': ['00000','00000','00000','11111','00000','00000','00000'],
'+': ['00000','00100','00100','11111','00100','00100','00000'],
'/': ['00001','00010','00100','01000','10000','00000','00000'],
'%': ['11001','11010','00100','01000','10011','10011','00000'],
' ': ['00000','00000','00000','00000','00000','00000','00000'] };
function text(cv, s, x, y, c) {
  let cx = x;
  for (const ch of String(s)) {
    const g = F[ch] || F[' '];
    for (let r = 0; r < 7; r++) {
      for (let k = 0; k < 5; k++) if (g[r][k] === '1') px(cv, cx + k, y + r, c);
    }
    cx += 6;
  }
}
const COL = { up: [34,211,165], dn: [255,77,109], ema: [255,176,32],
entry: [255,106,193], stop: [255,77,109], price: [53,196,240] };
function chartPng(cs, o) {
  try {
    const W = 720, H = 400, cv = cvNew(W, H);
    const N = Math.min(90, cs.length);
    const view = cs.slice(-N), off = cs.length - N;
    let lo = Infinity, hi = -Infinity;
    view.forEach(c => { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); });
    if (o.entry) { lo = Math.min(lo, o.entry); hi = Math.max(hi, o.entry); }
    if (o.stop) { lo = Math.min(lo, o.stop); hi = Math.max(hi, o.stop); }
    const pad = (hi - lo) * .08 || 1e-9;
    lo -= pad; hi += pad;
    const top = 16, bot = H - 12;
    const y = v => top + (hi - v) / (hi - lo) * (bot - top);
    const cw = (W - 8) / N;
    const x = i => 4 + i * cw + cw / 2;
    view.forEach((c, i) => {
      const col = c.c >= c.o ? COL.up : COL.dn;
      const xx = x(i) | 0;
      line(cv, xx, y(c.h), xx, y(c.l), col);
      const bt = y(Math.max(c.o, c.c)) | 0;
      const bb = y(Math.min(c.o, c.c)) | 0;
      const x0 = (xx - cw * .32) | 0, x1 = (xx + cw * .32) | 0;
      rect(cv, x0, bt, x1, Math.max(bb, bt + 1), col);
    });
    const cl = cs.map(c => c.c), e5 = emaArr(cl, 50);
    for (let i = 1; i < N; i++) {
      line(cv, x(i - 1), y(e5[off + i - 1]), x(i), y(e5[off + i]), COL.ema);
    }
    if (o.entry) {
      const yy = y(o.entry) | 0;
      dashH(cv, yy, 0, W, COL.entry);
      text(cv, fP(o.entry), 6, Math.max(2, yy - 9), COL.entry);
    }
    if (o.stop) {
      const yy = y(o.stop) | 0;
      dashH(cv, yy, 0, W, COL.stop);
      text(cv, fP(o.stop), 6, Math.min(H - 10, yy + 3), COL.stop);
    }
    if (o.price) {
      const yy = y(o.price) | 0;
      for (let xx = 0; xx < W; xx += 5) px(cv, xx, yy, COL.price);
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (dx * dx + dy * dy <= 16) px(cv, W - 10 + dx, yy + dy, COL.price);
        }
      }
      text(cv, fP(o.price), W - 78, Math.max(2, yy - 10), COL.price);
    }
    return pngEncode(W, H, cv.b);
  } catch (e) { console.log('chart err:', e.message); return null; }
}
async function tgPhoto(png, textMsg, kbRows) {
  let cap = textMsg, rest = '';
  if (cap.length > 1000) {
    const cut = cap.slice(0, 1000);
    const i = cut.lastIndexOf('\n');
    cap = cut.slice(0, i > 200 ? i : 1000);
    rest = textMsg.slice(cap.length);
  }
  if (png) {
    try {
      const form = new FormData();
      form.append('chat_id', TG_CHAT);
      form.append('caption', cap);
      form.append('parse_mode', 'HTML');
      form.append('photo', new Blob([png], { type: 'image/png' }), 'chart.png');
      if (kbRows) form.append('reply_markup', JSON.stringify({ inline_keyboard: kbRows }));
      const url = 'https://api.telegram.org/bot' + TG_TOKEN + '/sendPhoto';
      const r = await fetch(url, { method: 'POST', body: form });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { if (rest) await tg(rest); return j.result; }
      console.log('TG photo fail:', j.description);
    } catch (e) { console.log('TG photo err:', e.message); }
  }
  const m = await tg(textMsg, kbRows);
  if (rest) await tg(rest);
  return m;
}
/* ---------- рынок / стратегия ---------- */
const fP = v => v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(4) : v.toFixed(6);
function K(t, o, h, l, c, v, q) {
  return { t: +t, o: +o, h: +h, l: +l, c: +c, v: +v || 0, q: +q || 0 };
}
async function fromBybit(sym, limit) {
  let err = null;
  const hosts = ['https://api.bybit.com', 'https://api.bytick.com'];
  for (const h of hosts) {
    try {
      const u = h + '/v5/market/kline?category=spot&symbol=' + sym;
      const j = await fetchJ(u + '&interval=60&limit=' + limit);
      if (j.retCode !== 0) throw new Error(j.retMsg);
      return j.result.list.map(a => K(a[0], a[1], a[2], a[3], a[4], a[5], a[6])).reverse().slice(0, -1);
    } catch (e) { err = e; }
  }
  throw err || new Error('bybit');
}
async function fromBinance(sym, limit) {
  let err = null;
  const hosts = ['https://api.binance.com', 'https://data-api.binance.vision'];
  for (const h of hosts) {
    try {
      const u = h + '/api/v3/klines?symbol=' + sym + '&interval=1h&limit=' + limit;
      const j = await fetchJ(u);
      return j.map(a => K(a[0], a[1], a[2], a[3], a[4], a[5], a[7])).slice(0, -1);
    } catch (e) { err = e; }
  }
  throw err || new Error('binance');
}
async function fromMexc(sym, limit) {
  const u = 'https://api.mexc.com/api/v3/klines?symbol=' + sym;
  const j = await fetchJ(u + '&interval=60m&limit=' + limit);
  return j.map(a => K(a[0], a[1], a[2], a[3], a[4], a[5], a[7])).slice(0, -1);
}
async function fromCC(sym, limit) {
  const b = sym.replace(/USDT$/, '');
  const u = 'https://min-api.cryptocompare.com/data/v2/histohour';
  const j = await fetchJ(u + '?fsym=' + b + '&tsym=USD&limit=' + limit);
  if (j.Response !== 'Success' || !j.Data) throw new Error('cc пусто');
  if (!Array.isArray(j.Data.Data)) throw new Error('cc пусто');
  return j.Data.Data.filter(a => a.close > 0).map(a => {
    return K(a.time * 1000, a.open, a.high, a.low, a.close, a.volumefrom, a.volumeto);
  }).slice(0, -1);
}
const FROM = { bybit: fromBybit, binance: fromBinance, mexc: fromMexc, cc: fromCC };
async function klineClosed(sym, limit) {
  let lastErr = null;
  for (const s of Object.keys(FROM)) {
    if (dead.has(s)) continue;
    try {
      const cs = await FROM[s](sym, limit);
      if (!cs || cs.length < 40) throw new Error('короткая');
      usedSrc = s;
      return cs;
    } catch (e) {
      const net = /fetch failed|ETIMEDOUT|ECONNRESET|abort|network/i;
      if (e.down || net.test(e.message || '')) dead.add(s);
      lastErr = e;
    }
  }
  throw lastErr || new Error('нет источника ' + sym);
}
async function priceOf(sym) {
  try {
    const u = 'https://api.bybit.com/v5/market/tickers?category=spot&symbol=' + sym;
    const j = await fetchJ(u);
    return +j.result.list[0].lastPrice;
  } catch (e) {}
  try {
    const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=' + sym);
    return +j.lastPrice;
  } catch (e) {}
  return null;
}
async function universe() {
  const bybit = new Map(), binance = new Map();
  try {
    const j = await fetchJ('https://api.bybit.com/v5/market/tickers?category=spot');
    j.list.forEach(t => bybit.set(t.symbol, +t.turnover24h));
  } catch (e) {}
  try {
    const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr');
    j.forEach(t => binance.set(t.symbol, +t.quoteVolume));
  } catch (e) {}
  const out = [];
  const push = (base, kind) => {
    const cands = kind === 'stock' ? [base + 'xUSDT', base + 'XUSDT'] : [base + 'USDT'];
    for (const s of cands) {
      const turn = Math.max(bybit.get(s) || 0, binance.get(s) || 0);
      const floor = kind === 'stock' ? CFG.minTurnStock : CFG.minTurnCrypto;
      if (turn >= floor) { out.push({ sym: s, base: base, kind: kind, turn: turn }); return; }
    }
  };
  WALT_STOCKS.forEach(b => push(b, 'stock'));
  WALT_CRYPTO.forEach(b => push(b, 'crypto'));
  out.sort((a, b) => b.turn - a.turn);
  return out.slice(0, 80);
}
function atr(cs, i) {
  let s = 0, n = 0;
  for (let k = Math.max(1, i - 13); k <= i; k++) {
    const tr = Math.max(cs[k].h - cs[k].l, Math.abs(cs[k].h - cs[k - 1].c), Math.abs(cs[k].l - cs[k - 1].c));
    s += tr; n++;
  }
  return n ? s / n : 0;
}
function emaArr(cl, n) {
  const k = 2 / (n + 1), o = new Array(cl.length);
  let e = cl[0];
  for (let i = 0; i < cl.length; i++) { e = i ? cl[i] * k + e * (1 - k) : cl[0]; o[i] = e; }
  return o;
}
function coinBull(cs) {
  if (!cs || cs.length < 210) return false;
  const cl = cs.map(c => c.c);
  const e5 = emaArr(cl, 50), e2 = emaArr(cl, 200), i = cl.length - 1;
  return cl[i] > e5[i] && e5[i] > e2[i];
}
function bleed(cs) {
  const n = cs.length;
  if (n < 250) return false;
  const cl = cs.map(c => c.c), e2 = emaArr(cl, 200);
  const i = n - 1, look = CFG.bleedDays * 24;
  if (i < look + 210) return false;
  const slope = (e2[i] / e2[i - look] - 1) * 100;
  let below = 0;
  for (let j = i - look + 1; j <= i; j++) if (cl[j] < e2[j]) below++;
  return slope <= -CFG.bleedSlope || below / look >= CFG.bleedFrac;
}
function don(cs) {
  const i = cs.length - 1;
  let hh = -Infinity;
  for (let k = i - 20; k < i; k++) if (cs[k].h > hh) hh = cs[k].h;
  return { hh: hh, A: atr(cs, i), price: cs[i].c };
}
function stepPos(p, cs) {
  const entry = p.entry, risk = p.risk, A = p.A;
  let exit = null;
  for (const c of cs) {
    if (c.t <= p.lastT) continue;
    p.bars++;
    if (c.o <= p.stop) {
      exit = { price: c.o, kind: p.stop > p.stop0 + 1e-9 ? 'трейл' : 'стоп', t: c.t };
      p.lastT = c.t; break;
    }
    if (c.l <= p.stop) {
      exit = { price: p.stop, kind: p.stop > p.stop0 + 1e-9 ? 'трейл' : 'стоп', t: c.t };
      p.lastT = c.t; break;
    }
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
async function btcPrice() {
  const tries = [];
  tries.push(async () => {
    const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT');
    return { p: +j.lastPrice, c: +j.priceChangePercent, s: 'binance' };
  });
  tries.push(async () => {
    const j = await fetchJ('https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT');
    const t = j.result.list[0];
    return { p: +t.lastPrice, c: +t.price24hPcnt * 100, s: 'bybit' };
  });
  for (const f of tries) {
    try { const r = await f(); if (r.p > 0) { BTC = r; return r; } } catch (e) {}
  }
  return BTC;
}
function closePos(p, price, kind, note) {
  const costR = (CFG.feePct * 2 / 100) * p.entry / p.risk;
  const r = (price - p.entry) / p.risk - costR;
  const qty = p.qty || CFG.sizeUsd / p.entry;
  const pnl = qty * (price - p.entry);
  state.journal.push({ sym: p.sym, tE: p.tEntry, tX: Date.now(), e: p.entry, x: price,
    r: +r.toFixed(4), kind: kind, bars: p.bars, usd: +pnl.toFixed(2),
    src: p.src || 'walt', note: note || '' });
  if (state.journal.length > 600) state.journal = state.journal.slice(-600);
  state.pos = state.pos.filter(x => x !== p);
  state.cool[p.sym] = Date.now();
  return { r: r, pnl: pnl };
}
/* ---------- кнопки ---------- */
async function pollCallbacks() {
  const j = await tgApi('getUpdates', { offset: state.tgOffset, limit: 100, timeout: 0, allowed_updates: ['callback_query'] });
  if (!j.ok || !Array.isArray(j.result)) return;
  for (const u of j.result) {
    state.tgOffset = u.update_id + 1;
    const cq = u.callback_query;
    if (!cq) continue;
    await tgApi('answerCallbackQuery', { callback_query_id: cq.id });
    const data = String(cq.data || '');
    const mid = cq.message && cq.message.message_id;
    const id = data.split(':')[1];
    if (data.startsWith('bok:')) {
      const o = state.offers.find(x => x.id === id && x.status === 'open');
      if (!o) { if (mid) await tgEdit(mid, '⌛ Оффер уже неактуален.'); continue; }
      const px2 = await priceOf(o.sym) || o.entry;
      let cs = null;
      try { cs = await klineClosed(o.sym, 240); } catch (e) {}
      const A = cs ? atr(cs, cs.length - 1) : o.A;
      const stop = px2 - CFG.stopAtr * A;
      const risk = px2 - stop;
      o.status = 'taken';
      state.pos.push({ sym: o.sym, base: o.base, kind: o.kind, src: 'walt', status: 'live',
        usd: CFG.sizeUsd, qty: CFG.sizeUsd / px2, entry: px2, stop: stop, stop0: stop,
        risk: risk, A: A, peak: px2, bars: 0, lastT: cs ? cs[cs.length - 1].t : 0,
        tEntry: Date.now(), lastPx: px2 });
      const aw = [];
      aw.push(['Куплено по', '≈ ' + fP(px2)]);
      aw.push(['Стоп', fP(stop) + ' (−' + (risk / px2 * 100).toFixed(2) + '%)']);
      aw.push(['Трейл', CFG.trailAtr + '×ATR после +1R']);
      aw.push(['Время', '≤ ' + CFG.hold + ' св']);
      let t = '✅ <b>Принято · ' + o.base + '</b>\n\n' + kb(aw);
      t += '\nДальше веду сам: пришлю «🔴 ПРОДАЖА»';
      t += ' с кнопкой в нужный момент.';
      if (mid) await tgEdit(mid, t);
    } else if (data.startsWith('bno:')) {
      const o = state.offers.find(x => x.id === id && x.status === 'open');
      if (o) o.status = 'skip';
      if (mid) await tgEdit(mid, '✖ <b>Пропущено · ' + (o ? o.base : '') + '</b>\nОффер закрыт. Напоминаний не будет.');
    } else if (data.startsWith('sold:')) {
      const p = state.pos.find(x => x.id === id && x.status === 'sell');
      if (!p) { if (mid) await tgEdit(mid, '✅ Уже записано.'); continue; }
      const px2 = await priceOf(p.sym) || p.sellAt;
      const res = closePos(p, px2, p.sellKind, 'подтверждено кнопкой');
      const dw = [];
      dw.push(['Продано по', '≈ ' + fP(px2)]);
      dw.push(['Результат', (res.r >= 0 ? '+' : '') + res.r.toFixed(2) + ' R']);
      dw.push(['P&L', (res.pnl >= 0 ? '+' : '') + res.pnl.toFixed(2) + ' $']);
      dw.push(['В журнале', state.journal.length + ' сделок']);
      if (mid) await tgEdit(mid, '✅ <b>Записано · ' + p.base + '</b>\n\n' + kb(dw));
    }
  }
}
/* ---------- ведение позиций ---------- */
async function managePositions() {
  const events = [];
  for (const p of state.pos.slice()) {
    try {
      const cs = await klineClosed(p.sym, 220);
      p.lastPx = cs[cs.length - 1].c;
      if (p.status === 'live') {
        const exit = stepPos(p, cs);
        if (!exit) continue;
        if ((p.src || 'walt') === 'walt') {
          p.status = 'sell';
          p.sellAt = exit.price;
          p.sellKind = exit.kind;
          p.sellT = Date.now();
          p.id = p.id || ('p' + Date.now().toString(36));
          const sw = [];
          sw.push(['Сигнал', fP(exit.price)]);
          sw.push(['Текущая', fP(p.lastPx)]);
          sw.push(['R на сигнале', (exit.r >= 0 ? '+' : '') + exit.r.toFixed(2) + ' R']);
          sw.push(['Держали', p.bars + '/' + CFG.hold + ' св']);
          let t = btcHead();
          t += '\n\n🔴 <b>ПРОДАЖА · ' + p.base + '</b>  ·  ' + exit.kind + '\n\n';
          t += kb(sw);
          t += '\n<b>Действие:</b> продай весь объём в Walt';
          t += ' и нажми кнопку ниже.\n';
          t += 'Не нажмёшь за ' + CFG.sellWinH + ' ч —';
          t += ' запишу по цене сигнала сам.\n\n';
          t += posOneLine();
          const kbSell = [];
          kbSell.push([{ text: '✅ Продал по рынку', callback_data: 'sold:' + p.id }]);
          kbSell.push([{ text: '👛 Открыть Walt', url: WALT_URL }]);
          const png = chartPng(cs, { entry: p.entry, stop: p.stop, price: p.lastPx });
          const m = await tgPhoto(png, t, kbSell);
          if (m) p.sellMsg = m.message_id;
          events.push('sell:' + p.sym);
        } else {
          const res = closePos(p, exit.price, exit.kind, 'бумага');
          let t = '🔴 ВЫХОД (бумага) ' + p.sym + ' · ' + exit.kind;
          t += ' · ' + (res.r >= 0 ? '+' : '') + res.r.toFixed(2) + 'R';
          events.push(t);
        }
      } else if (p.status === 'sell') {
        const late = Date.now() - (p.sellT || 0) > CFG.sellWinH * 3600e3;
        if (!late) continue;
        const res = closePos(p, p.sellAt, p.sellKind, 'нет подтверждения');
        if (p.sellMsg) {
          let t = '⚠ <b>Без подтверждения · ' + p.base + '</b>\n';
          t += 'Записал по цене сигнала ' + fP(p.sellAt) + ':  ';
          t += (res.r >= 0 ? '+' : '') + res.r.toFixed(2) + ' R.';
          await tgEdit(p.sellMsg, t);
        }
        events.push('auto-close:' + p.sym);
      }
    } catch (e) { console.log('pos err', p.sym, e.message); }
  }
  return events;
}
async function expireOffers() {
  const now = Date.now();
  for (const o of state.offers) {
    const old = o.status === 'open' && now - o.t > CFG.offerTtlMin * 60e3;
    if (!old) continue;
    o.status = 'expired';
    if (o.msgId) {
      let t = '⌛ <b>Оффер протух · ' + o.base + '</b>\n';
      t += 'Прошло ' + CFG.offerTtlMin + ' мин — пробой устарел.\n';
      t += 'Новый сигнал пришлю отдельным сообщением.';
      await tgEdit(o.msgId, t);
    }
  }
  state.offers = state.offers.filter(o => o.status === 'open' || now - o.t < 24 * 3600e3);
}
/* ---------- сигналы ---------- */
async function scanSignals(uni, crash) {
  const cache = {};
  const candles = async sym => {
    if (!cache[sym]) cache[sym] = await klineClosed(sym, 300);
    return cache[sym];
  };
  const events = [];
  const watch = [];
  let checked = 0, gated = 0;
  const now = Date.now();
  for (const u of uni) {
    if (state.pos.some(p => p.sym === u.sym)) continue;
    const hasOff = state.offers.some(o => o.sym === u.sym && o.status === 'open');
    if (hasOff) continue;
    try {
      const cs = await candles(u.sym);
      checked++;
      const own = coinBull(cs), bl = bleed(cs), d = don(cs);
      if (d.A > 0) {
        const dA = (d.hh - d.price) / d.A;
        const dP = (d.hh - d.price) / d.price * 100;
        if (own && !bl && dA <= CFG.watchAtr && dA > -1) {
          watch.push({ sym: u.sym, base: u.base, dA: dA, dP: dP, hh: d.hh, ready: dA <= CFG.readyAtr });
        }
        const coolOk = !state.watchAlert[u.sym] || now - state.watchAlert[u.sym] > CFG.watchCoolH * 3600e3;
        if (own && !bl && dA <= CFG.readyAtr && dA > -0.2 && coolOk) {
          state.watchAlert[u.sym] = now;
          const rw = [];
          rw.push(['До входа', dA.toFixed(1) + ' ATR / ' + dP.toFixed(1) + '%']);
          rw.push(['Вход', fP(d.hh) + ' (закрытие выше)']);
          rw.push(['Стоп после входа', fP(d.hh - CFG.stopAtr * d.A)]);
          rw.push(['Тренд', 'свой ✔']);
          let t = btcHead();
          t += '\n\n🎯 <b>ГОТОВ К ПРОБОЮ · ' + u.base + '</b>\n\n';
          t += kb(rw);
          t += '\nСигнал «🟢 ОРДЕР» придёт, когда часовая';
          t += ' свеча <b>закроется</b> выше входа.\n';
          t += 'Пока это наблюдение, не заявка.\n\n';
          t += posOneLine();
          const png = chartPng(cs, { entry: d.hh, stop: d.hh - CFG.stopAtr * d.A, price: d.price });
          await tgPhoto(png, t);
          events.push('ready-sent:' + u.sym);
        }
      }
      const openOff = state.offers.filter(o => o.status === 'open').length;
      if (state.pos.length + openOff >= CFG.maxPos) continue;
      if (!own || bl) { gated++; continue; }
      if (crash) { gated++; continue; }
      const cool = state.cool[u.sym];
      if (cool && now - cool < CFG.coolH * 3600e3) continue;
      if (!(d.A > 0) || !(d.price > d.hh)) continue;
      const entry = d.price;
      const stop = entry - CFG.stopAtr * d.A;
      const risk = entry - stop;
      if (!(risk > 0)) continue;
      const qty = CFG.sizeUsd / entry;
      const id = 'o' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36);
      const o = { id: id, sym: u.sym, base: u.base, kind: u.kind, entry: entry, stop: stop,
        risk: risk, A: d.A, qty: qty, t: now, status: 'open', msgId: null };
      const rows = [];
      rows.push(['Сумма', '$' + CFG.sizeUsd]);
      rows.push(['Кол-во', '≈ ' + qty.toPrecision(4)]);
      rows.push(['Вход', '≈ ' + fP(entry) + ' (market)']);
      rows.push(['Стоп', fP(stop) + ' (−' + (risk / entry * 100).toFixed(2) + '%)']);
      rows.push(['Риск', '≈ $' + (CFG.sizeUsd * risk / entry).toFixed(1)]);
      rows.push(['Трейл', CFG.trailAtr + '×ATR после +1R']);
      rows.push(['Время', '≤ ' + CFG.hold + ' св']);
      let t = btcHead();
      t += '\n\n🟢 <b>ОРДЕР → WALT · ' + u.base + '</b>';
      t += '  <i>' + (u.kind === 'stock' ? 'акция x' : 'крипто') + '</i>\n\n';
      t += kb(rows);
      t += '\n<b>Шаги:</b>\n';
      t += '1️⃣ Открой Walt кнопкой ниже\n';
      t += '2️⃣ Купи ' + u.base + ' на $' + CFG.sizeUsd + ' по рынку\n';
      t += '3️⃣ Вернись и нажми «✅ Купил» — возьму на сопровождение\n';
      t += '\n⏳ Оффер живёт ' + CFG.offerTtlMin + ' мин.\n';
      t += 'На картинке: розовый пунктир — вход, красный — стоп.\n\n';
      t += posOneLine();
      const kbBuy = [];
      kbBuy.push([
        { text: '✅ Купил в Walt', callback_data: 'bok:' + id },
        { text: '✖ Пропустить', callback_data: 'bno:' + id }
      ]);
      kbBuy.push([{ text: '👛 Открыть Walt', url: WALT_URL }]);
      const png = chartPng(cs, { entry: entry, stop: stop, price: entry });
      const m = await tgPhoto(png, t, kbBuy);
      if (m) { o.msgId = m.message_id; state.offers.push(o); events.push('offer:' + u.sym); }
    } catch (e) { console.log('sig err', u.sym, e.message); }
  }
  watch.sort((a, b) => a.dA - b.dA);
  return { events: events, watch: watch, checked: checked, gated: gated };
}
/* ---------- main ---------- */
async function main() {
  await tgApi('deleteWebhook', { drop_pending_updates: false });
  await btcPrice();
  const crash = BTC && BTC.c <= CFG.crashPct;
  if (crash && !state.crashTold) {
    state.crashTold = 1;
    let t = btcHead() + '\n⏸ <b>КРАШ-ПАУЗА</b>\n';
    t += 'BTC ' + BTC.c.toFixed(1) + '% за 24ч ≤ ' + CFG.crashPct + '%.\n';
    t += 'Новые ордера не шлю; открытые позиции веду';
    t += ' по стопам/трейлу как обычно; «готов»-алерты идут.';
    await tg(t);
  }
  if (!crash && state.crashTold) {
    state.crashTold = 0;
    let t = btcHead() + '\n▶ <b>Краш-пауза снята</b>\n';
    t += 'BTC ' + (BTC ? BTC.c.toFixed(1) : '—') + '% за 24ч. Ордера снова возможны.';
    await tg(t);
  }
  await pollCallbacks();
  const evPos = await managePositions();
  await expireOffers();
  let uni = [];
  try { uni = await universe(); } catch (e) { console.log('uni:', e.message); }
  const res = await scanSignals(uni, crash);
  const all = evPos.concat(res.events);
  for (const t of all) {
    const skip = t.startsWith('sell:') || t.startsWith('auto-close:');
    const skip2 = t.startsWith('offer:') || t.startsWith('ready-sent:');
    if (skip || skip2) continue;
    await tg(btcHead() + '\n\n' + t + '\n\n' + posOneLine());
  }
  const now = Date.now();
  if (!state.lastBeat || now - state.lastBeat > CFG.beatH * 3600e3) {
    state.lastBeat = now;
    const openOff = state.offers.filter(o => o.status === 'open');
    const hhmm = new Date().toISOString().slice(11, 16);
    let t = '🕐 <b>ЧАСОВОЙ ОТЧЁТ</b>  ' + hhmm + ' UTC\n';
    t += btcHead() + '\n\n';
    t += posBlock() + '\n\n';
    if (openOff.length) {
      t += '⏳ <b>Ждут твоего тапа:</b>  ';
      t += openOff.map(o => o.base).join(', ') + '\n\n';
    }
    t += watchBlock(res.watch) + '\n\n';
    t += '📊 Вселенная Walt <b>' + uni.length + '</b>';
    t += '  ·  проверено ' + res.checked;
    t += '  ·  вне тренда/сток ' + res.gated + '\n';
    t += '🔔 Событий за прогон: ' + all.length;
    t += '  ·  журнал: ' + state.journal.length;
    t += '  ·  размер сделки $' + CFG.sizeUsd;
    if (crash) t += '\n⏸ краш-пауза: новые ордера выключены';
    await tg(t);
  }
  if (!state.started) {
    state.started = true;
    let t = '☁️ <b>SpotScr cloud v73 онлайн</b>  ·  схема B\n';
    t += btcHead() + '\n\n';
    t += '<b>Как это работает</b>\n';
    t += '1️⃣ Слежу за активами Walt (крипта + акции x)\n';
    t += '2️⃣ Пробой Дончиана-20 в своём тренде → ОРДЕР с картинкой и кнопками\n';
    t += '3️⃣ Ты покупаешь в Walt одним тапом и жмёшь «✅ Купил»\n';
    t += '4️⃣ Веду позицию: стоп / трейл / время → «🔴 ПРОДАЖА» с кнопкой\n\n';
    const sw = [];
    sw.push(['Размер сделки', '$' + CFG.sizeUsd]);
    sw.push(['Макс позиций', String(CFG.maxPos)]);
    sw.push(['Стоп', CFG.stopAtr + '×ATR']);
    sw.push(['Трейл', CFG.trailAtr + '×ATR после +1R']);
    sw.push(['Время', CFG.hold + ' св']);
    sw.push(['Проверка', 'каждые 5 мин']);
    t += kb(sw);
    await tg(t);
  }
  state.last = new Date().toISOString();
  state.src = usedSrc;
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1));
  console.log('done src=' + usedSrc + ' pos=' + state.pos.length + ' events=' + all.length);
}
main().catch(e => { console.error('FATAL', e); process.exitCode = 1; })
  .finally(() => {
    try { fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1)); } catch (e) {}
  });
