// SpotScr cloud scanner v5: цепочка источников, динамическая вселенная, журнал сделок, сводка в TG
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TG_TOKEN = process.env.TG_TOKEN || '9111785505:AAE-UO8eTMHSBe7GKmJZeupi7ahMdWaCJKs';
const TG_CHAT = process.env.TG_CHAT || '960378369';
const UA = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', Accept: 'application/json' };
const STATE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'state.json');

const CFG = {
  maxCoins: 40,      // сколько монет брать во вселенную по обороту
  minTurn: 300000,   // порог оборота за 24ч, $
  stopAtr: 1.25,     // стоп, ×ATR
  trailAtr: 5.25,    // трейл, ×ATR (включается после +1R)
  hold: 48,          // максимум свечей в позиции
  riskPct: 0.25,     // риск на сделку, %
  bullOnly: true,    // входы только при BTC в полном быке
  maxPos: 6,         // максимум одновременных позиций
  feePct: 0.1        // комиссия за сторону, %
};

const EXC = new Set(['BTC','ETH','BNB','SOL','XRP','DOGE','ADA','TRX','TON','LINK','AVAX','LTC','BCH','DOT','SHIB','XLM','HBAR','SUI','USDC','USDE','FDUSD','DAI','TUSD','WBTC','WETH','STETH','EUR','GBP','USD1','USDP','PYUSD','USDS','BUSD','GUSD','USDD','FRAX','LUSD','MIM','USTC','OUSD','HUSD','USDT']);

let state = { pos: [], journal: [], last: '', started: false, btcWarned: false, src: '', lastDigest: 0 };
try { state = Object.assign(state, JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))); } catch (e) {}
if (!Array.isArray(state.pos)) state.pos = [];
if (!Array.isArray(state.journal)) state.journal = [];

const sleep = ms => new Promise(r => setTimeout(r, ms));
class Down extends Error { constructor(m) { super(m); this.down = true; } }
let dead = new Set(), usedSrc = '';

async function fetchJ(url, ms = 9000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (r.status === 429 || r.status === 403 || r.status === 451 || r.status >= 500) throw new Down('HTTP ' + r.status);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}
const baseOf = sym => sym.replace(/USDT$/, '');
const K = (t, o, h, l, c) => ({ t: +t, o: +o, h: +h, l: +l, c: +c });
const clean = (sym, turn, price) => sym.endsWith('USDT') && !EXC.has(sym.slice(0, -4)) && !/(UP|DOWN)USDT$/.test(sym) && !/\d[LS]$/.test(sym) && +price > 0 && +turn >= CFG.minTurn;

/* ---------- источники свечей ---------- */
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
      usedSrc = s;
      return cs;
    } catch (e) {
      const isDown = e.down || /fetch failed|ETIMEDOUT|ECONNRESET|abort|network/i.test(e.message || '');
      if (isDown) { dead.add(s); console.log('источник ' + s + ' недоступен (гео/блок), пропускаю на этот прогон'); }
      else console.log('источник ' + s + ' не дал ' + sym + ': ' + e.message);
      lastErr = e;
    }
  }
  throw lastErr || new Error('нет источника для ' + sym);
}

/* ---------- динамическая вселенная (без фикс-пака) ---------- */
async function uniBinance() {
  const j = await fetchJ('https://data-api.binance.vision/api/v3/ticker/24hr');
  return j.filter(t => clean(t.symbol, t.quoteVolume, t.lastPrice))
    .sort((a, b) => +b.quoteVolume - +a.quoteVolume)
    .slice(0, CFG.maxCoins).map(t => t.symbol);
}
async function uniMexc() {
  const j = await fetchJ('https://api.mexc.com/api/v3/ticker/24hr');
  return j.filter(t => clean(t.symbol, t.quoteVolume, t.lastPrice))
    .sort((a, b) => +b.quoteVolume - +a.quoteVolume)
    .slice(0, CFG.maxCoins).map(t => t.symbol);
}
async function uniBybit() {
  let err = null;
  for (const h of ['https://api.bybit.com', 'https://api.bytick.com']) {
    try {
      const j = await fetchJ(h + '/v5/market/tickers?category=spot');
      return j.list.filter(t => clean(t.symbol, t.turnover24h, t.lastPrice))
        .sort((a, b) => +b.turnover24h - +a.turnover24h)
        .slice(0, CFG.maxCoins).map(t => t.symbol);
    } catch (e) { err = e; }
  }
  throw err || new Error('bybit tickers');
}
async function universe() {
  const chain = [['binance', uniBinance], ['mexc', uniMexc], ['bybit', uniBybit]];
  let lastErr = null;
  for (const [name, fn] of chain) {
    try {
      const list = await fn();
      if (list.length >= 5) { console.log('вселенная из ' + name + ': ' + list.length + ' монет'); return list; }
      throw new Error('короткий список');
    } catch (e) { lastErr = e; console.log('вселенная ' + name + ' не получилась: ' + e.message); }
  }
  throw lastErr || new Error('нет вселенной');
}

/* ---------- индикаторы и логика ---------- */
function atr(cs, i) {
  let s = 0, n = 0;
  for (let k = Math.max(1, i - 13); k <= i; k++) { s += Math.max(cs[k].h - cs[k].l, Math.abs(cs[k].h - cs[k - 1].c), Math.abs(cs[k].l - cs[k - 1].c)); n++; }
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

/* ---------- главный проход ---------- */
async function main() {
  let bull = false, bullOk = false;
  try { bull = CFG.bullOnly ? await btcBull() : true; bullOk = true; state.src = usedSrc; }
  catch (e) { console.log('BTC data unavailable:', e.message); bull = false; }
  if (!bullOk && !state.btcWarned) { state.btcWarned = true; await tg('⚠️ Нет данных BTC ни с одного источника. Новые входы пропущены, открытые позиции ведутся.'); }
  if (bullOk && state.btcWarned) { state.btcWarned = false; await tg('✅ Данные BTC восстановлены (источник: ' + usedSrc + '). Скан работает штатно.'); }

  const cache = {};
  const candles = async (sym, limit) => { if (!cache[sym]) cache[sym] = await klineClosed(sym, limit || 150); return cache[sym]; };
  const events = [];

  for (const p of state.pos.slice()) {
    try {
      const cs = await candles(p.sym, 200);
      const exit = stepPos(p, cs);
      if (exit) {
        state.pos = state.pos.filter(x => !(x.sym === p.sym && x.tEntry === p.tEntry));
        state.journal.push({ sym: p.sym, tE: p.tEntry, tX: exit.t, e: p.entry, x: exit.price, r: +exit.r.toFixed(4), kind: exit.kind, bars: exit.bars });
        if (state.journal.length > 600) state.journal = state.journal.slice(-600);
        events.push('🔴 ВЫХОД <b>' + p.sym + '</b> · ' + exit.kind + '\nвход ' + fP(p.entry) + ' → выход ' + fP(exit.price) + '\nR ' + (exit.r >= 0 ? '+' : '') + exit.r.toFixed(2) + ' · свечей ' + exit.bars + '\nоткрытых осталось ' + state.pos.length + ' · в журнале ' + state.journal.length);
      }
    } catch (e) { console.log('pos err', p.sym, e.message); }
  }

  let uni = [];
  if (bull) { try { uni = await universe(); } catch (e) { console.log('вселенная недоступна:', e.message); } }
  for (const sym of uni) {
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
  if (bull) console.log('вселенная проверена: ' + uni.length + ' монет');
  else console.log('BTC не в быке (или нет данных) — новые входы запрещены, только ведём открытые.');

  if (!state.started) {
    state.started = true;
    events.unshift('☁️ SpotScr cloud онлайн.\nвселенная: top-' + CFG.maxCoins + ' по обороту (динамически) · ТФ 1ч · источник: ' + (usedSrc || '—') + '\nбык-фильтр ' + (bull ? 'да' : 'нет') + ' · стоп ' + CFG.stopAtr + ' ATR · трейл ' + CFG.trailAtr + ' ATR · держим ' + CFG.hold + ' св\nБуду писать входы/выходы и сводку раз в 7 дней.');
  }
  for (const t of events) await tg(t);

  if (!state.lastDigest || Date.now() - state.lastDigest > 7 * 86400e3) {
    state.lastDigest = Date.now();
    const j = state.journal;
    if (j.length) {
      const n = j.length, w = j.filter(t => t.r > 0).length, sum = j.reduce((a, t) => a + t.r, 0);
      const byC = {};
      for (const t of j) byC[t.sym] = (byC[t.sym] || 0) + t.r;
      const top = Object.entries(byC).sort((a, b) => b[1] - a[1]);
      await tg('📊 Сводка за 7 дней (cloud)\nзакрыто ' + n + ' · win ' + Math.round(w / n * 100) + '% · ΣR ' + sum.toFixed(1) + ' · сред ' + (sum / n).toFixed(2) + 'R\nоткрыто ' + state.pos.length + ' · источник ' + (usedSrc || '—') + '\nтоп: ' + (top[0] ? top[0][0] + ' ' + top[0][1].toFixed(1) + 'R' : '—') + '\nхудшая: ' + (top.length ? top[top.length - 1][0] + ' ' + top[top.length - 1][1].toFixed(1) + 'R' : '—') + '\nЖурнал: cloud/state.json в репозитории.');
    }
  }

  state.last = new Date().toISOString();
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 1));
  console.log('done. src=' + (usedSrc || 'none') + ' dead=[' + [...dead].join(',') + '] bull=' + bull + ' bullOk=' + bullOk + ' uni=' + uni.length + ' pos=' + state.pos.length + ' journal=' + state.journal.length + ' events=' + events.length);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
