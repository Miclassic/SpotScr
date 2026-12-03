// SpotScr cloud scanner v9 — единый трейдер: пробой Дончиана-20, монетная автономия,
// часовой отчёт с BTC и открытыми позициями, алерты о готовых пробоях.
// Запуск: node cloud/scan.mjs (GitHub Actions, cron). Состояние: cloud/state.json рядом со скриптом.
// Секреты TG_TOKEN / TG_CHAT перекрывают зашитые значения.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TG_TOKEN = process.env.TG_TOKEN || '9111785505:AAE-UO8eTMHSBe7GKmJZeupi7ahMdWaCJKs';
const TG_CHAT = process.env.TG_CHAT || '960378369';
const UA = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', Accept: 'application/json' };
const STATE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'state.json');

const CFG = {
  maxCoins: 40, minTurn: 300000,
  stopAtr: 1.25, trailAtr: 5.25, hold: 48, riskPct: 0.25, maxPos: 6, feePct: 0.1,
  coolH: 2, bleedDays: 10, bleedSlope: 2, bleedFrac: 0.7,
  watchAtr: 2.5, readyAtr: 1, watchCoolH: 6, beatH: 1
};
// мажоры, стейблы, золото и yield-токены не торгуем пробоем
const EXC = new Set(['BTC','ETH','BNB','SOL','XRP','DOGE','ADA','TRX','TON','LINK','AVAX','LTC','BCH','DOT','SHIB','XLM','HBAR','SUI','USDC','USDE','FDUSD','DAI','TUSD','WBTC','WETH','STETH','EUR','GBP','USD1','USDP','PYUSD','USDS','BUSD','GUSD','USDD','FRAX','LUSD','MIM','USTC','OUSD','HUSD','USDT','XAUT','PAXG','XAU','XAG','RWUSD','USDY','USYC','OUSG','USTB','BUIDL','USDR']);

let state = { pos: [], journal: [], last: '', started: false, src: '', watchAlert: {}, cool: {}, lastBeat: 0 };
try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))); } catch (e) {}
if (!Array.isArray(state.pos)) state.pos = [];
if (!Array.isArray(state.journal)) state.journal = [];
if (!state.watchAlert || typeof state.watchAlert !== 'object') state.watchAlert = {};
if (!state.cool || typeof state.cool !== 'object') state.cool = {};

const sleep = ms => new Promise(r => setTimeout(r, ms));
class Down extends Error { constructor(m) { super(m); this.down = true; } }
let dead = new Set(), usedSrc = '', BTC = null;

async function fetchJ(url, ms = 9000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (r.status === 429 || r.status === 403 || r.status === 451 || r.status >= 500) throw new Down('HTTP ' + r.status);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}
const baseOf = sym => sym.replace(/USDT$/, '');
const K = (t, o, h, l, c) => ({ t: +t, o: +o, h: +h, l: +l, c: +c });
const clean = (sym, turn, price) => sym.endsWith('USDT') && !EXC.has(sym.slice(0, -4)) && !/(UP|DOWN)USDT$/.test(sym) && !/\d[LS]$/.test(sym) && +price > 0 && +turn >= CFG.minTurn;

async function fromBybit(sym, limit) {
  let err = null;
  for (const h of ['https://api.bybit.com', 'https://api.bytick.com']) {
    try {
      const j = await fetchJ(h + '/v5/market/kline?category=spot&symbol=' + sym + '&interval=60&limit=' + limit);
      if (j.retCode !== 0) throw new Error(j.retMsg);
      return j.result.list.map(a => K(a[0], a[1], a[2], a[3], a[4])).reverse().slice(0, -1);
    } catch (e) { err = e; }
  }
  throw err || new Error('bybit');
}
async function fromBinance(sym, limit) {
  let err = null;
  for (const h of ['https://api.binance.com', 'https://data-api.binance.vision']) {
    try {
      const j = await fetchJ(h + '/api/v3/klines?symbol=' + sym + '&interval=1h&limit=' + limit);
      return j.map(a => K(a[0], a[1], a[2], a[3], a[4])).slice(0, -1);
    } catch (e) { err = e; }
  }
  throw err || new Error('binance');
}
async function fromMexc(sym, limit) {
  const j = await fetchJ('https://api.mexc.com/api/v3/klines?symbol=' + sym + '&interval=1h&limit=' + limit);
  return j.map(a => K(a[0], a[1], a[2], a[3], a[4])).slice(0, -1);
}
async function fromCC(sym, limit) {
  const j = await fetchJ('https://min-api.cryptocompare.com/data/v2/histohour?fsym=' + baseOf(sym) + '&tsym=USD&limit=' + limit);
  if (j.Response !== 'Success' || !j.Data || !Array.isArray(j.Data.Data)) throw new Error('cc пусто для ' + sym);
  return j.Data.Data.map(a => K(a.time * 1000, a.open, a.high, a.low, a.close)).slice(0, -1);
}
async function fromKraken(sym, limit) {
  const m = { BTC: 'XBT', ETH: 'ETH', SOL: 'SOL' }; const b = m[baseOf(sym)];
  if (!b) throw new Error('kraken: пары нет');
  const j = await fetchJ('https://api.kraken.com/0/public/OHLC?pair=' + b + 'USD&interval=60');
  const key = Object.keys(j.result).find(k => k !== 'last');
  if (!key) throw new Error('kraken пусто');
  return j.result[key].map(a => K(a[0] * 1000, a[1], a[2], a[3], a[4])).slice(0, -1);
}
async function fromCoinbase(sym, limit) {
  const j = await fetchJ('https://api.exchange.coinbase.com/products/' + baseOf(sym) + '-USD/candles?granularity=3600');
  if (!Array.isArray(j) || !j.length) throw new Error('coinbase пусто');
  return j.map(a => K(a[0] * 1000, a[3], a[2], a[1], a[4])).reverse().slice(0, -1);
}
const FROM = { bybit: fromBybit, binance: fromBinance, mexc: fromMexc, cc: fromCC, kraken: fromKraken, coinbase: fromCoinbase };
const SRC = Object.keys(FROM);

async function klineClosed(sym, limit) {
  let lastErr = null;
  for (const s of SRC) {
    if (dead.has(s)) continue;
    try {
      const cs = await FROM[s](sym, limit);
      if (!cs || cs.length < 40) throw new Error('короткая история');
      usedSrc = s; return cs;
    } catch (e) {
      const isDown = e.down || /fetch failed|ETIMEDOUT|ECONNRESET|abort|network/i.test(e.message || '');
      if (isDown) { dead.add(s); console.log('источник ' + s + ' недоступен, пропускаю'); }
      else console.log('источник ' + s + ' не дал ' + sym + ': ' + e.message);
      lastErr = e;
    }
  }
  throw lastErr || new Error('нет источника для ' + sym);
}

async function uniBybit() {
  let err = null;
  for (const h of ['https://api.bybit.com', 'https://api.bytick.com']) {
    try {
      const j = await fetchJ(h + '/v5/market/tickers?category=spot');
      return j.list.filter(t => clean(t.symbol, t.turnover24h, t.lastPrice)).sort((a, b) => +b.turnover24h - +a.turnover24h).slice(0, CFG.maxCoins).map(t => t.symbol);
    } catch (e) { err = e; }
  }
  throw err || new Error('bybit tickers');
}
async function uniBinance() {
  const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr');
  return j.filter(t => clean(t.symbol, t.quoteVolume, t.lastPrice)).sort((a, b) => +b.quoteVolume - +a.quoteVolume).slice(0, CFG.maxCoins).map(t => t.symbol);
}
async function uniMexc() {
  const j = await fetchJ('https://api.mexc.com/api/v3/ticker/24hr');
  return j.filter(t => clean(t.symbol, t.quoteVolume, t.lastPrice)).sort((a, b) => +b.quoteVolume - +a.quoteVolume).slice(0, CFG.maxCoins).map(t => t.symbol);
}
async function universe() {
  const chain = [['bybit', uniBybit], ['binance', uniBinance], ['mexc', uniMexc]];
  let lastErr = null;
  for (const [name, fn] of chain) {
    try { const l = await fn(); if (l.length >= 5) { console.log('вселенная ' + name + ': ' + l.length); return l; } throw new Error('короткий список'); }
    catch (e) { lastErr = e; console.log('вселенная ' + name + ': ' + e.message); }
  }
  throw lastErr || new Error('нет вселенной');
}

function atr(cs, i) { let s = 0, n = 0; for (let k = Math.max(1, i - 13); k <= i; k++) { s += Math.max(cs[k].h - cs[k].l, Math.abs(cs[k].h - cs[k - 1].c), Math.abs(cs[k].l - cs[k - 1].c)); n++; } return n ? s / n : 0; }
function emaArr(cl, n) { const k = 2 / (n + 1), o = new Array(cl.length); let e = cl[0]; for (let i = 0; i < cl.length; i++) { e = i ? cl[i] * k + e * (1 - k) : cl[0]; o[i] = e; } return o; }
function coinBull(cs) { if (!cs || cs.length < 210) return false; const cl = cs.map(c => c.c), e5 = emaArr(cl, 50), e2 = emaArr(cl, 200), i = cl.length - 1; return cl[i] > e5[i] && e5[i] > e2[i]; }
function bleed(cs) {
  const n = cs.length; if (n < 250) return false;
  const cl = cs.map(c => c.c), e2 = emaArr(cl, 200), i = n - 1, look = CFG.bleedDays * 24;
  if (i < look + 210) return false;
  const slope = (e2[i] / e2[i - look] - 1) * 100;
  let below = 0; for (let j = i - look + 1; j <= i; j++) if (cl[j] < e2[j]) below++;
  return slope <= -CFG.bleedSlope || below / look >= CFG.bleedFrac;
}
function don(cs) { const i = cs.length - 1; let hh = -Infinity; for (let k = i - 20; k < i; k++) if (cs[k].h > hh) hh = cs[k].h; return { hh, A: atr(cs, i), price: cs[i].c }; }
function signal(cs) {
  const d = don(cs); if (!(d.A > 0) || !(d.price > d.hh)) return null;
  const entry = d.price, stop = entry - CFG.stopAtr * d.A, risk = entry - stop;
  return risk > 0 ? { entry, stop, risk, A: d.A, t: cs[cs.length - 1].t } : null;
}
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
  if (exit) { const costR = (CFG.feePct * 2 / 100) * entry / risk; exit.r = (exit.price - entry) / risk - costR; exit.bars = p.bars; }
  return exit;
}
const fP = v => v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(4) : v.toFixed(6);

async function btcPrice() {
  const tries = [
    async () => { const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT'); return { p: +j.lastPrice, c: +j.priceChangePercent, s: 'binance' }; },
    async () => { const j = await fetchJ('https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT'); const t = j.result.list[0]; return { p: +t.lastPrice, c: +t.price24hPcnt * 100, s: 'bybit' }; },
    async () => { const j = await fetchJ('https://api.mexc.com/api/v3/ticker/24hr?symbol=BTCUSDT'); return { p: +j.lastPrice, c: +j.priceChangePct * 100, s: 'mexc' }; },
    async () => { const j = await fetchJ('https://min-api.cryptocompare.com/data/pricemultifull?fsyms=BTC&tsyms=USD'); const d = j.RAW.BTC.USD; return { p: +d.PRICE, c: +d.CHANGEPCT24HOUR, s: 'cc' }; }
  ];
  for (const f of tries) { try { const r = await f(); if (r.p > 0) { BTC = r; return r; } } catch (e) {} }
  return BTC;
}
const btcLine = () => BTC ? '₿ BTC $' + (BTC.p >= 1000 ? BTC.p.toFixed(0) : BTC.p.toFixed(2)) + ' (' + (BTC.c >= 0 ? '+' : '') + BTC.c.toFixed(2) + '% 24ч) · ' + BTC.s : '₿ BTC н/д';
function posLines() {
  if (!state.pos.length) return 'Открытых позиций нет.';
  return 'Открыто ' + state.pos.length + '/' + CFG.maxPos + ':\n' + state.pos.map(p => {
    const last = p.lastPx || p.entry, r = (last - p.entry) / p.risk;
    const dS = (last - p.stop) / last * 100, act = p.entry + p.risk, dA = (act - last) / last * 100;
    return '• ' + p.sym + ' ' + (r >= 0 ? '+' : '') + r.toFixed(2) + 'R · цена ' + fP(last) + ' · до стопа −' + Math.abs(dS).toFixed(2) + '% · до трейла ' + (dA >= 0 ? '+' : '') + dA.toFixed(2) + '% · ' + p.bars + '/' + CFG.hold + ' св';
  }).join('\n');
}
const watchLines = w => w.length ? 'Близкие к пробою (свой тренд):\n' + w.map(x => '• ' + x.sym + ' ' + x.dA.toFixed(1) + ' ATR / ' + x.dP.toFixed(1) + '% · вход ' + fP(x.hh) + ' · ' + (x.ready ? 'ГОТОВ ≤1 ATR' : 'подход')).join('\n') : 'Близких к пробою (свой тренд) нет.';
async function tg(text) {
  try {
    const r = await fetch('https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true }) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) console.log('TG fail:', j.description);
  } catch (e) { console.log('TG err:', e.message); }
}

async function main() {
  await btcPrice();
  const now = Date.now();
  const cache = {};
  const candles = async (sym, limit) => { if (!cache[sym]) cache[sym] = await klineClosed(sym, limit || 220); return cache[sym]; };
  const events = [];

  for (const p of state.pos.slice()) {
    try {
      const cs = await candles(p.sym, 220);
      p.lastPx = cs[cs.length - 1].c;
      const exit = stepPos(p, cs);
      if (exit) {
        state.pos = state.pos.filter(x => !(x.sym === p.sym && x.tEntry === p.tEntry));
        state.cool[p.sym] = now;
        state.journal.push({ sym: p.sym, tE: p.tEntry, tX: exit.t, e: p.entry, x: exit.price, r: +exit.r.toFixed(4), kind: exit.kind, bars: exit.bars });
        if (state.journal.length > 600) state.journal = state.journal.slice(-600);
        events.push('🔴 ВЫХОД <b>' + p.sym + '</b> · ' + exit.kind + '\nвход ' + fP(p.entry) + ' → выход ' + fP(exit.price) + '\nR ' + (exit.r >= 0 ? '+' : '') + exit.r.toFixed(2) + ' · свечей ' + exit.bars);
      }
    } catch (e) { console.log('pos err', p.sym, e.message); }
  }
  for (const k in state.cool) if (now - state.cool[k] > 7 * 86400e3) delete state.cool[k];

  let uni = []; try { uni = await universe(); } catch (e) { console.log('вселенная недоступна:', e.message); }
  let checked = 0, gated = 0; const watch = [];
  for (const sym of uni) {
    if (state.pos.length >= CFG.maxPos) break;
    if (state.pos.some(p => p.sym === sym)) continue;
    try {
      const cs = await candles(sym, 220); checked++;
      const own = coinBull(cs), bl = bleed(cs), d = don(cs);
      if (d.A > 0) {
        const dA = (d.hh - d.price) / d.A, dP = (d.hh - d.price) / d.price * 100;
        if (own && !bl && dA <= CFG.watchAtr && dA > -1) watch.push({ sym, dA, dP, hh: d.hh, ready: dA <= CFG.readyAtr });
        if (own && !bl && dA <= CFG.readyAtr && dA > -0.2) {
          if (!state.watchAlert[sym] || now - state.watchAlert[sym] > CFG.watchCoolH * 3600e3) {
            state.watchAlert[sym] = now;
            events.push('🎯 ГОТОВ К ПРОБОЮ <b>' + sym + '</b>\nдо входа ' + dA.toFixed(1) + ' ATR / ' + dP.toFixed(1) + '%\nвход ' + fP(d.hh) + ' · свой тренд ✔');
          }
        }
      }
      if (!own || bl) { gated++; continue; }
      if (state.cool[sym] && now - state.cool[sym] < CFG.coolH * 3600e3) continue;
      const s = signal(cs); if (!s) continue;
      state.pos.push({ sym, entry: s.entry, stop: s.stop, stop0: s.stop, risk: s.risk, A: s.A, peak: s.entry, bars: 0, lastT: s.t, tEntry: s.t, lastPx: s.entry });
      state.cool[sym] = now;
      events.push('🟢 ВХОД <b>' + sym + '</b> · тренд монеты\nцена ' + fP(s.entry) + '\nстоп ' + fP(s.stop) + ' (−' + (s.risk / s.entry * 100).toFixed(2) + '%)\nриск ' + CFG.riskPct + '% · держим ≤' + CFG.hold + ' св · трейл ' + CFG.trailAtr + ' ATR');
    } catch (e) { console.log('sig err', sym, e.message); }
  }
  watch.sort((a, b) => a.dA - b.dA);

  for (const t of events) await tg(btcLine() + '\n' + t + '\n\n' + posLines());

  if (!state.lastBeat || now - state.lastBeat > CFG.beatH * 3600e3) {
    state.lastBeat = now;
    await tg('🕐 SpotScr · часовой отчёт ' + new Date().toISOString().slice(11, 16) + ' UTC\n' + btcLine() + '\nвселенная ' + uni.length + ' · проверено ' + checked + ' · вне тренда/сток ' + gated + '\n\n' + posLines() + '\n\n' + watchLines(watch.slice(0, 5)) + '\n\nсобытий за прогон: ' + events.length + ' · журнал ' + state.journal.length + ' · источник ' + (usedSrc || '—'));
  }
  if (!state.started) {
    state.started = true;
    await tg(btcLine() + '\n☁️ SpotScr cloud онлайн.\nмонет ' + CFG.maxCoins + ' · ТФ 1ч · монетная автономия (BTC не спрашиваем)\nстоп ' + CFG.stopAtr + ' ATR · трейл ' + CFG.trailAtr + ' ATR · держим ' + CFG.hold + ' св · риск ' + CFG.riskPct + '%\nПишу входы/выходы, готовые пробои и часовой отчёт с BTC и позициями.');
  }

  state.last = new Date().toISOString(); state.src = usedSrc;
  console.log('done. src=' + (usedSrc || 'none') + ' dead=[' + [...dead].join(',') + '] pos=' + state.pos.length + ' journal=' + state.journal.length + ' events=' + events.length);
}

main()
  .catch(e => { console.error('FATAL', e); process.exitCode = 1; })
  .finally(() => { try { fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1)); } catch (e) { console.log('state write err:', e.message); } });
