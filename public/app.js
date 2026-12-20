// Mes CD WoW: cooldowns d'artisanat + valeur de mes objets à l'hôtel des ventes de WoW Forever.
// Prix : API publique d'Umbral Market (gratuite, sans clé, à créditer). Données perso : sur le téléphone.

const PRICE_API = 'https://umbralmarket.com/api/forever/v1';
const ITEMS = {
  el: { id: 14342, name: 'Étoffe lunaire', short: 'Lunaire', abbr: 'ÉL', tint: '#C9B8FF', job: 'Couture' },
  sr: { id: 15409, name: 'Sel raffiné', short: 'Sel', abbr: 'SR', tint: '#E6E9EF', job: 'Travail du cuir' },
  ar: { id: 12360, name: 'Barre d’arcanite', short: 'Arcanite', abbr: 'AR', tint: '#FF9F6B', job: 'Alchimie' },
};
const KINDS = ['el', 'sr', 'ar'];
const PERIODS = [['1 j', '24h', '24 h'], ['1 sem', '7d', '7 jours'], ['1 m', '30d', '30 jours'], ['Tout', 'all', 'depuis le lancement']];
const DEFAULT_DUR = { el: 92, sr: 72, ar: 48 };
const STORE_KEY = 'mescd:v1';
const CACHE_MS = 30 * 60 * 1000;
const H = 3600 * 1000;

// ---------- state ----------
const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
const S = {
  deviceId: saved.deviceId || crypto.randomUUID(),
  server: saved.server || null,            // { region, set, label, faction, house }
  onboarded: !!saved.onboarded,
  qty: { el: 0, sr: 0, ar: 0, ...saved.qty },
  dur: { ...DEFAULT_DUR, ...saved.dur },
  cds: saved.cds || [],                    // { id, perso, kind, readyAt }
  notif: !!saved.notif,
  tab: location.hash === '#cd' ? 'cd' : 'actifs',
  sel: 'total', period: '1 sem', edit: false,
  hist: {},                                // `${house}:${kind}:${period}` -> points
  push: null,                             // true when the notification server answers
  houses: null, sheet: null, onbRegion: saved.server?.region || 'eu', onbSet: null, onbFaction: saved.server?.faction || 'alliance',
};
function save() {
  const { deviceId, server, onboarded, qty, dur, cds, notif } = S;
  localStorage.setItem(STORE_KEY, JSON.stringify({ deviceId, server, onboarded, qty, dur, cds, notif }));
}
save();

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('fr-FR');
function money(copper, short = false) {
  const c = Math.round(copper);
  const po = Math.floor(c / 10000), pa = Math.floor((c % 10000) / 100);
  return short ? `${nf.format(po)} po` : `${nf.format(po)} po ${String(pa).padStart(2, '0')}`;
}
function pctText(a, b) { const p = (b - a) / a * 100; return `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1).replace('.', ',')} %`; }
function fmtLeft(ms) {
  if (ms <= 0) return 'Prêt !';
  const min = Math.ceil(ms / 60000), d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  if (d) return `${d} j ${h} h`;
  if (h) return `${h} h ${String(m).padStart(2, '0')}`;
  return `${m} min`;
}
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const tipFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit' });
const tipDayFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
function fmtReadyAt(t) { return `${dayFmt.format(t)} à ${timeFmt.format(t)}`; }
// Calendar reminder (.ics): the phone's calendar rings when the CD is ready, with no server at all.
function icsDate(t) { return new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
function downloadReminder(c) {
  const it = ITEMS[c.kind];
  const title = `CD prêt : ${it.name} (${c.perso})`.replace(/[,;\\]/g, ' ');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mes CD WoW//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${c.id}-${c.readyAt}@mes-cd-wow`, `DTSTAMP:${icsDate(Date.now())}`, `DTSTART:${icsDate(c.readyAt)}`, `DTEND:${icsDate(c.readyAt + 15 * 60000)}`,
    `SUMMARY:${title}`, `DESCRIPTION:${c.perso} peut relancer son CD ${it.name}.`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'];
  const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `cd-${c.kind}-${c.perso.replace(/[^\p{L}\p{N}]+/gu, '-')}.ics`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const ICON_BELL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>';
let toastTimer;
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = msg;
  document.body.appendChild(el); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.remove(), 3500);
}
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// ---------- prices ----------
async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
async function loadHistory(kind, period) {
  const key = `${S.server.house}:${kind}:${period}`;
  if (S.hist[key]) return S.hist[key];
  const cacheKey = `mescd:h:${S.server.region}:${key}`;
  const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
  if (cached && Date.now() - cached.at < CACHE_MS) return (S.hist[key] = cached.points);
  try {
    const d = await getJson(`${PRICE_API}/history/${ITEMS[kind].id}?region=${S.server.region}&house=${S.server.house}&period=${period}`);
    const points = d.points.filter((p) => p[1] && p[2]); // [ts, minp, mkt, med, qty]
    localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), points }));
    return (S.hist[key] = points);
  } catch (e) {
    if (cached) return (S.hist[key] = cached.points);
    throw e;
  }
}
let loading = null;
async function ensurePrices() {
  if (!S.server) return;
  const period = PERIODS.find((p) => p[0] === S.period)[1];
  const need = [];
  for (const k of KINDS) for (const p of new Set(['24h', period])) if (!S.hist[`${S.server.house}:${k}:${p}`]) need.push([k, p]);
  if (!need.length) return;
  const id = need.map((n) => n.join()).join('|');
  if (loading === id) return;
  loading = id;
  try {
    await Promise.all(need.map(([k, p]) => loadHistory(k, p)));
    S.priceError = null;
  } catch (e) {
    S.priceError = 'Prix indisponibles pour le moment. Réessaie dans quelques minutes.';
  }
  loading = null;
  render();
}
function hist(kind, period) { return S.hist[`${S.server.house}:${kind}:${period}`]; }
function current(kind) { const h = hist(kind, '24h'); return h && h.length ? { minp: h[h.length - 1][1], mkt: h[h.length - 1][2] } : null; }
function totalSeries(period) {
  const series = KINDS.map((k) => hist(k, period));
  if (series.some((s) => !s)) return null;
  const maps = series.map((s) => new Map(s.map((p) => [p[0], p[2]])));
  const ts = [...maps[0].keys()].filter((t) => maps.every((m) => m.has(t))).sort((a, b) => a - b);
  return ts.map((t) => [t, KINDS.reduce((sum, k, i) => sum + S.qty[k] * maps[i].get(t), 0)]);
}

// ---------- chart ----------
const CW = 350, TOP = 8, BOT = 128, BAR_BOT = 176;
function downsample(arr, n = 70) {
  const step = Math.max(1, Math.floor(arr.length / n));
  const out = arr.filter((_, i) => i % step === 0);
  if (out[out.length - 1] !== arr[arr.length - 1]) out.push(arr[arr.length - 1]);
  return out;
}
function chartModel() {
  const [, period, label] = PERIODS.find((p) => p[0] === S.period);
  if (S.sel === 'total') {
    const all = totalSeries(period);
    if (!all || all.length < 2) return null;
    const v = all.map((p) => p[1]);
    return { kind: 'total', label, points: downsample(all).map((p) => ({ t: p[0], avg: p[1] })),
      stats: [['Maintenant', money(v[v.length - 1], true)], ['Bas', money(Math.min(...v), true)], ['Moyenne', money(v.reduce((a, b) => a + b, 0) / v.length, true)], ['Haut', money(Math.max(...v), true)]],
      first: v[0], last: v[v.length - 1] };
  }
  const h = hist(S.sel, period);
  if (!h || h.length < 2) return null;
  const lows = h.map((p) => p[1]), avgs = h.map((p) => p[2]);
  return { kind: S.sel, label, points: downsample(h).map((p) => ({ t: p[0], low: p[1], avg: p[2], qty: p[4] || 0 })),
    stats: [['Actuel', money(current(S.sel)?.minp ?? lows[lows.length - 1])], ['Bas', money(Math.min(...lows))], ['Moyenne', money(avgs.reduce((a, b) => a + b, 0) / avgs.length)], ['Haut', money(Math.max(...avgs))]],
    first: avgs[0], last: avgs[avgs.length - 1] };
}
function chartSvg(m) {
  const vals = m.points.flatMap((p) => (m.kind === 'total' ? [p.avg] : [p.low, p.avg]));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || hi * 0.05 || 1; lo -= pad; hi += pad;
  const y = (v) => BOT - (v - lo) / (hi - lo) * (BOT - TOP);
  const n = m.points.length, x = (i) => i * CW / (n - 1);
  const path = (key, step) => m.points.map((p, i) => (i === 0 ? `M0 ${y(p[key]).toFixed(1)}` : step ? `H${x(i).toFixed(1)} V${y(p[key]).toFixed(1)}` : `L${x(i).toFixed(1)} ${y(p[key]).toFixed(1)}`)).join(' ');
  const grid = [0.25, 0.5, 0.75].map((f) => { const gy = TOP + f * (BOT - TOP); const v = hi - f * (hi - lo);
    return `<line x1="0" y1="${gy}" x2="${CW}" y2="${gy}" stroke="#1A1F2A"/><text x="${CW - 2}" y="${gy - 4}" text-anchor="end" fill="#8A91A0" font-size="10" paint-order="stroke" stroke="#0B0D12" stroke-width="3">${esc(m.kind === 'total' ? money(v, true) : `${Math.round(v / 10000)} po`)}</text>`; }).join('');
  const up = m.last >= m.first;
  if (m.kind === 'total') {
    const line = path('avg');
    const color = up ? '#46D18A' : '#FF7A6B';
    return `<svg viewBox="0 0 ${CW} ${BOT + 8}" role="img" aria-label="Valeur de mes actifs sur ${esc(m.label)}">${grid}<path d="${line} L${CW} ${BOT + 8} L0 ${BOT + 8} Z" fill="${color}" opacity=".12"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/><line class="cross" x1="-10" x2="-10" y1="0" y2="${BOT + 8}" stroke="#6F7684" stroke-dasharray="3 3"/></svg>`;
  }
  const qmax = Math.max(...m.points.map((p) => p.qty), 1), bw = Math.max(1.5, CW / n * 0.6);
  const bars = m.points.map((p, i) => { const h = Math.max(1, p.qty / qmax * 34); const bx = i * (CW - bw) / (n - 1); return `M${bx.toFixed(1)} ${(BAR_BOT - h).toFixed(1)}h${bw.toFixed(1)}V${BAR_BOT}H${bx.toFixed(1)}Z`; }).join('');
  return `<svg viewBox="0 0 ${CW} ${BAR_BOT + 2}" role="img" aria-label="Prix de ${esc(ITEMS[m.kind].name)} sur ${esc(m.label)}">${grid}<path d="${bars}" fill="#4A5160"/><path d="${path('avg')}" fill="none" stroke="#5AA9FF" stroke-width="2" stroke-linejoin="round"/><path d="${path('low', true)}" fill="none" stroke="#E8B54A" stroke-width="2" stroke-linejoin="round"/><line class="cross" x1="-10" x2="-10" y1="0" y2="${BAR_BOT}" stroke="#6F7684" stroke-dasharray="3 3"/></svg>`;
}
let lastModel = null;
function bindChart() {
  const box = document.querySelector('.chart');
  if (!box || !lastModel) return;
  const tip = box.querySelector('.tip'), cross = box.querySelector('.cross');
  const show = (ev) => {
    const r = box.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
    const i = Math.round(f * (lastModel.points.length - 1)), p = lastModel.points[i];
    const px = i / (lastModel.points.length - 1);
    cross.setAttribute('x1', px * CW); cross.setAttribute('x2', px * CW);
    const when = (S.period === '1 m' || S.period === 'Tout' ? tipDayFmt : tipFmt).format(p.t * 1000);
    tip.textContent = lastModel.kind === 'total' ? `${when} · ${money(p.avg, true)}` : `${when} · bas ${money(p.low)} · moy. ${money(p.avg)}`;
    tip.hidden = false;
    tip.style.left = `${Math.min(r.width - tip.offsetWidth / 2, Math.max(tip.offsetWidth / 2, px * r.width))}px`;
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('x1', -10); cross.setAttribute('x2', -10); };
  box.addEventListener('pointerdown', show); box.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) show(e); });
  box.addEventListener('pointerleave', hide); box.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') setTimeout(hide, 1500); });
}

// ---------- views ----------
const ICON_CHART = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8M15 7h6v6"/></svg>';
const ICON_CLOCK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg>';
const ICON_GEAR = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>';

function viewActifs() {
  const curs = Object.fromEntries(KINDS.map((k) => [k, current(k)]));
  const ready = KINDS.every((k) => curs[k]);
  const total = ready ? KINDS.reduce((s, k) => s + S.qty[k] * curs[k].mkt, 0) : null;
  const period = PERIODS.find((p) => p[0] === S.period);
  const ts = totalSeries(period[1]);
  const hasQty = KINDS.some((k) => S.qty[k] > 0);
  let chg = '';
  if (ts && ts.length > 1 && hasQty) {
    const a = ts[0][1], b = ts[ts.length - 1][1];
    chg = `<span class="chg ${b >= a ? 'up' : 'down'}">${b >= a ? '▲ +' : '▼ −'}${money(Math.abs(b - a), true)} (${pctText(a, b)})</span> <span class="muted">sur ${period[2]}</span>`;
  }
  const m = chartModel(); lastModel = m;
  const selName = S.sel === 'total' ? 'Valeur de mes actifs' : `<a href="https://umbralmarket.com/forever/item/${ITEMS[S.sel].id}" target="_blank" rel="noopener">${esc(ITEMS[S.sel].name)}</a>`;
  return `<div class="wrap">
    <div class="eyebrow">Si je vends tout · ${esc(S.server.label)} ${esc(factionLabel(S.server.faction))}</div>
    <div class="big num">${total == null ? '…' : nf.format(Math.floor(total / 10000))}<small>po</small></div>
    <div class="num" style="min-height:20px">${hasQty ? chg : '<span class="muted">Indique tes quantités plus bas pour voir ton total.</span>'}</div>
    ${S.priceError ? `<div class="note warn">${esc(S.priceError)}</div>` : ''}
    <div class="pills" role="group" aria-label="Courbe affichée">
      ${[['total', 'Total'], ...KINDS.map((k) => [k, ITEMS[k].short])].map(([k, l]) => `<button class="pill ${S.sel === k ? 'on' : ''}" data-act="sel" data-k="${k}" aria-pressed="${S.sel === k}">${l}</button>`).join('')}
    </div>
    <div class="between" style="margin-top:14px"><span style="font-size:14px">${selName}</span>${m ? `<span class="chg num ${m.last >= m.first ? 'up' : 'down'}" style="font-size:13px">${m.last >= m.first ? '▲' : '▼'} ${pctText(m.first, m.last)}</span>` : ''}</div>
    ${m ? `<div class="stats num">${m.stats.map(([l, v], i) => `<div class="stat"><span>${l}</span><b style="color:${i === 1 && m.kind !== 'total' ? 'var(--gold)' : i === 2 && m.kind !== 'total' ? 'var(--blue)' : 'var(--text)'}">${v}</b></div>`).join('')}</div>
      <div class="chart">${chartSvg(m)}<div class="tip num" hidden></div></div>
      <div class="legend">${m.kind === 'total' ? '<span>Valeur de mes actifs au prix du marché</span>' : '<span><i style="background:var(--gold)"></i>Prix le plus bas</span><span><i style="background:var(--blue)"></i>Prix du marché</span><span><i class="sq" style="background:var(--bar)"></i>Quantité en vente</span>'}</div>`
      : `<div class="skeleton">${S.sel === 'total' && !hasQty && ready ? 'Indique tes quantités pour voir la courbe du total.' : 'Chargement des prix…'}</div>`}
    <div class="periods" role="group" aria-label="Période">${PERIODS.map(([l]) => `<button class="${S.period === l ? 'on' : ''}" data-act="period" data-k="${l}" aria-pressed="${S.period === l}">${l}</button>`).join('')}</div>
    <div class="section-title"><h2>Mes objets</h2><button class="link-btn" data-act="edit">${S.edit ? 'Terminé' : 'Modifier les quantités'}</button></div>
    ${KINDS.map((k) => { const c = curs[k];
      return S.edit
        ? `<div class="item-row"><span class="dot" style="background:${ITEMS[k].tint}"></span><label class="grow" for="q-${k}"><span style="font-size:14px;font-weight:600">${ITEMS[k].name}</span><span class="sub">${c ? money(c.mkt) + ' l’unité' : '…'}</span></label><input id="q-${k}" class="qty-input num" type="number" inputmode="numeric" min="0" step="1" value="${S.qty[k]}" data-qty="${k}"></div>`
        : `<button class="item-row" data-act="sel" data-k="${k}"><span class="dot" style="background:${ITEMS[k].tint}"></span><span class="grow"><span style="font-size:14px;font-weight:600">${ITEMS[k].name}</span><span class="sub num">${c ? money(c.mkt) + ' l’unité' : '…'}</span></span><span class="right num"><span style="font-size:14px;font-weight:600">${c ? money(S.qty[k] * c.mkt, true) : '…'}</span><span class="sub">× ${nf.format(S.qty[k])}</span></span></button>`; }).join('')}
    <span class="credit">Prix : <a href="https://umbralmarket.com/forever" target="_blank" rel="noopener">Data by Umbral Market</a>, au prix du marché (moyenne des 15 % d’annonces les moins chères).</span>
  </div>`;
}

function cdState(c) {
  const left = c.readyAt - Date.now();
  const dur = S.dur[c.kind] * H;
  return { left, ready: left <= 0, pct: Math.round(Math.min(1, Math.max(0, 1 - left / dur)) * 100) };
}
function cdListHtml() {
  if (!S.cds.length) return `<p class="empty">Aucun CD pour l’instant.<br>Ajoute ceux de tes persos, même s’ils sont déjà en recharge.</p>`;
  const persos = [...new Set(S.cds.map((c) => c.perso))];
  return persos.map((p) => `<section class="group"><h2>${esc(p)}</h2>${S.cds.filter((c) => c.perso === p).sort((a, b) => a.readyAt - b.readyAt).map((c) => {
    const st = cdState(c), it = ITEMS[c.kind];
    return `<div class="cd ${st.ready ? 'ready' : ''}">
      <span class="badge" style="background:${it.tint}" aria-hidden="true">${it.abbr}</span>
      <button class="main" data-act="edit-cd" data-id="${c.id}" aria-label="Modifier ${esc(it.name)} de ${esc(p)}">
        <span class="between"><span style="font-size:14px;font-weight:600">${it.name}</span><span class="num" data-left="${c.id}" style="font-size:13px;font-weight:600;color:${st.ready ? 'var(--up)' : '#C9CDD6'}">${st.ready ? 'Prêt !' : 'dans ' + fmtLeft(st.left)}</span></span>
        <span class="bar"><span style="display:block;height:6px;border-radius:3px;width:${st.pct}%;background:${st.ready ? 'var(--up)' : 'var(--gold)'}"></span></span>
        <span class="sub num" style="font-size:12px;color:var(--dim)">${st.ready ? 'À relancer' : 'Prêt ' + fmtReadyAt(c.readyAt)}</span>
      </button>
      ${st.ready ? `<button class="done-btn" data-act="done" data-id="${c.id}">Fait</button>` : S.push === false ? `<button class="icon-btn" data-act="remind" data-id="${c.id}" aria-label="Ajouter un rappel au calendrier pour ${esc(it.name)} de ${esc(p)}" style="color:var(--gold)">${ICON_BELL}</button>` : ''}
    </div>`; }).join('')}</section>`).join('');
}
function viewCd() {
  return `<div class="wrap">
    <div class="head"><h1 style="font-size:28px">Mes CD</h1><button class="icon-btn" data-act="settings" aria-label="Réglages">${ICON_GEAR}</button></div>
    ${S.push === false ? (S.cds.some((c) => c.readyAt > Date.now()) ? `<div class="note">Touche la cloche d’un CD pour ajouter un rappel dans le calendrier du téléphone : il sonnera quand le CD sera prêt.</div>` : '') : S.push && !S.notif ? `<div class="note">Les notifications sont coupées. <button class="link-btn" data-act="notif-on" style="height:auto;padding:0">Les activer</button></div>` : ''}
    ${cdListHtml()}
    <button class="add-btn" data-act="add-cd">+ Ajouter un CD</button>
  </div>`;
}
function factionLabel(f) { return { alliance: 'Alliance', horde: 'Horde', neutral: 'Bassin-Noir (neutre)' }[f] || f; }

function viewOnboarding() {
  if (!S.server) {
    const sets = S.houses?.sets?.filter((s) => !s.empty) || [];
    return `<div class="wrap" style="padding-bottom:40px">
      <h1 style="font-size:30px;line-height:1.15;margin-top:12px">Tes CD et ton or, au même endroit</h1>
      <p class="muted" style="font-size:15px;line-height:1.5">Dis-nous où tu joues : on affichera les prix de ton hôtel des ventes.</p>
      <div class="field"><span>Région</span><div class="chips grow">${[['eu', 'Europe'], ['us', 'Amériques']].map(([v, l]) => `<button class="chip ${S.onbRegion === v ? 'on' : ''}" data-act="onb-region" data-k="${v}" aria-pressed="${S.onbRegion === v}">${l}</button>`).join('')}</div></div>
      <div class="field"><span>Type de serveur</span><div class="chips grow">${sets.length ? sets.map((s) => `<button class="chip ${S.onbSet === s.set ? 'on' : ''}" data-act="onb-set" data-k="${s.set}" aria-pressed="${S.onbSet === s.set}">${esc(realmLabel(s.label))}</button>`).join('') : `<span class="muted">${S.housesError ? esc(S.housesError) : 'Chargement…'}</span>`}</div></div>
      <div class="field"><span>Hôtel des ventes</span><div class="chips grow">${['alliance', 'horde', 'neutral'].map((f) => `<button class="chip ${S.onbFaction === f ? 'on' : ''}" data-act="onb-faction" data-k="${f}" aria-pressed="${S.onbFaction === f}">${{ alliance: 'Alliance', horde: 'Horde', neutral: 'Neutre' }[f]}</button>`).join('')}</div></div>
      <div style="margin-top:28px"><button class="primary" data-act="onb-next" ${S.onbSet ? '' : 'disabled'}>Continuer</button></div>
    </div>`;
  }
  return `<div class="wrap" style="padding-bottom:40px">
    <h1 style="font-size:28px;line-height:1.15;margin-top:12px">Des CD déjà en cours ?</h1>
    <p class="muted" style="font-size:15px;line-height:1.5">Ajoute les CD de tes persos. S’ils sont en recharge, recopie le temps restant affiché dans l’infobulle du sort en jeu.</p>
    ${cdListHtml()}
    <button class="add-btn" data-act="add-cd">+ Ajouter un CD</button>
    <div style="margin-top:24px;display:flex;flex-direction:column;gap:10px">
      <button class="primary" data-act="onb-done">${S.cds.length ? 'Terminer' : 'Passer, je n’ai pas de CD en cours'}</button>
    </div>
  </div>`;
}
function realmLabel(l) { return { PvE: 'PvE', PvP: 'JcJ', Roleplay: 'Jeu de rôle', 'Roleplay PvP': 'JdR JcJ' }[l] || l; }

// ---------- sheets ----------
function sheetAddCd(edit) {
  const persos = [...new Set(S.cds.map((c) => c.perso))];
  const f = S.form;
  const leftMs = edit ? Math.max(0, edit.readyAt - Date.now()) : 0;
  const lm = Math.ceil(leftMs / 60000);
  return `<div class="scrim" data-act="close"></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="between" style="align-items:center"><h2 id="sheet-title" style="font-size:20px">${edit ? 'Modifier le CD' : 'Ajouter un CD'}</h2><button class="icon-btn" data-act="close" aria-label="Fermer">✕</button></div>
    ${edit ? `<p class="muted" style="margin:8px 0 0">${esc(edit.perso)} · ${ITEMS[edit.kind].name}</p>` : `
    <div class="field"><span>Perso</span><div class="chips">${persos.map((p) => `<button class="chip ${f.perso === p ? 'on' : ''}" data-act="f-perso" data-k="${esc(p)}">${esc(p)}</button>`).join('')}<button class="chip ${f.perso === null ? 'on' : ''}" data-act="f-perso" data-k="">+ Nouveau</button></div>
      ${f.perso === null ? `<input class="text-input" id="f-name" maxlength="40" placeholder="Nom du perso" aria-label="Nom du nouveau perso" autocomplete="off" value="${esc(f.name || '')}">` : ''}</div>
    <div class="field"><span>CD</span><div class="chips grow">${KINDS.map((k) => `<button class="chip ${f.kind === k ? 'on' : ''}" data-act="f-kind" data-k="${k}">${ITEMS[k].short}</button>`).join('')}</div></div>`}
    <div class="field"><span>Temps restant affiché en jeu</span>
      <div class="time-inputs">
        <label>j<input id="f-d" type="number" inputmode="numeric" min="0" max="9" value="${edit ? Math.floor(lm / 1440) : 0}" aria-label="Jours"></label>
        <label>h<input id="f-h" type="number" inputmode="numeric" min="0" max="23" value="${edit ? Math.floor((lm % 1440) / 60) : 0}" aria-label="Heures"></label>
        <label>min<input id="f-m" type="number" inputmode="numeric" min="0" max="59" value="${edit ? lm % 60 : 0}" aria-label="Minutes"></label>
      </div>
      <span class="muted" style="font-size:12px;font-weight:400">Tout à 0 : le CD est prêt.</span></div>
    <div class="actions">
      <button class="primary" data-act="${edit ? 'save-cd' : 'create-cd'}">${edit ? 'Enregistrer' : 'Ajouter'}</button>
      ${edit && S.push === false && edit.readyAt > Date.now() ? '<button class="secondary" data-act="remind-edit">Ajouter un rappel au calendrier</button>' : ''}
      ${edit ? '<button class="danger" data-act="delete-cd">Supprimer ce CD</button>' : ''}
    </div>
  </div>`;
}
function sheetSettings() {
  const notifState = !('serviceWorker' in navigator && 'PushManager' in window)
    ? (isIos && !isStandalone ? 'Sur iPhone, ajoute d’abord l’appli à l’écran d’accueil : bouton Partager, puis « Sur l’écran d’accueil ». Ouvre-la ensuite depuis l’icône.' : 'Ce navigateur ne peut pas recevoir de notifications.')
    : S.notif ? 'Activées sur ce téléphone.' : 'Coupées.';
  return `<div class="scrim" data-act="close"></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="between" style="align-items:center"><h2 id="sheet-title" style="font-size:20px">Réglages</h2><button class="icon-btn" data-act="close" aria-label="Fermer">✕</button></div>
    ${S.push === false ? `<div class="field"><span>Rappels</span><span class="muted" style="font-weight:400;line-height:1.45">Cette version n’a pas de serveur de notifications. Touche la cloche d’un CD pour l’ajouter au calendrier du téléphone, qui te préviendra à l’heure dite. Refais-le après chaque « Fait ».</span></div>` : `<div class="field"><span>Notifications</span><span class="muted" style="font-weight:400">${esc(notifState)}</span>
      <div class="chips grow">${S.notif ? '<button class="chip" data-act="notif-test">Envoyer un test</button><button class="chip" data-act="notif-off">Couper</button>' : '<button class="chip on" data-act="notif-on">Activer</button>'}</div></div>`}
    <div class="field"><span>Hôtel des ventes</span><span class="muted" style="font-weight:400">${esc(S.server.region.toUpperCase())} · ${esc(realmLabel(S.server.label))} · ${esc(factionLabel(S.server.faction))}</span>
      <div class="chips grow"><button class="chip" data-act="change-server">Changer</button></div></div>
    <div class="field"><span>Durée des CD (heures)</span>
      <div class="time-inputs">${KINDS.map((k) => `<label>${ITEMS[k].short}<input type="number" inputmode="numeric" min="1" max="240" value="${S.dur[k]}" data-dur="${k}" aria-label="Durée du CD ${ITEMS[k].name} en heures"></label>`).join('')}</div>
      <span class="muted" style="font-size:12px;font-weight:400">Utilisée quand tu touches « Fait ».</span></div>
    <p class="credit" style="margin-top:20px">Prix : <a href="https://umbralmarket.com/forever" target="_blank" rel="noopener">Data by Umbral Market</a>. Tes persos, CD et quantités restent sur ce téléphone ; ${S.push ? 'seuls tes CD sont envoyés au serveur de l’appli pour les notifications.' : 'rien n’est envoyé ailleurs.'}</p>
  </div>`;
}

// ---------- render ----------
const app = document.getElementById('app');
const sheetRoot = document.getElementById('sheet-root');
function render() {
  if (!S.onboarded) app.innerHTML = viewOnboarding();
  else app.innerHTML = (S.tab === 'cd' ? viewCd() : viewActifs()) + `<nav class="tabs" aria-label="Onglets">
      <button class="${S.tab === 'actifs' ? 'on' : ''}" data-act="tab" data-k="actifs" aria-current="${S.tab === 'actifs' ? 'page' : 'false'}">${ICON_CHART}Mes actifs</button>
      <button class="${S.tab === 'cd' ? 'on' : ''}" data-act="tab" data-k="cd" aria-current="${S.tab === 'cd' ? 'page' : 'false'}">${ICON_CLOCK}Mes CD</button></nav>`;
  if (S.onboarded && S.tab === 'actifs') bindChart();
  renderSheet();
  if (S.onboarded && S.tab === 'actifs') ensurePrices();
  if (!S.onboarded && !S.server && !S.houses && !S.housesLoading) loadHouses();
}
function renderSheet() {
  const before = sheetRoot.innerHTML !== '';
  if (!S.sheet) { sheetRoot.innerHTML = ''; return; }
  if (S.sheet === 'add') sheetRoot.innerHTML = sheetAddCd(null);
  else if (S.sheet === 'settings') sheetRoot.innerHTML = sheetSettings();
  else sheetRoot.innerHTML = sheetAddCd(S.cds.find((c) => c.id === S.sheet.edit));
  if (!before) sheetRoot.querySelector('h2')?.setAttribute('tabindex', '-1'), sheetRoot.querySelector('h2')?.focus();
}
async function loadHouses() {
  S.housesLoading = true; S.housesError = null;
  try {
    S.houses = await getJson(`${PRICE_API}/houses?region=${S.onbRegion}`);
    const def = S.houses.sets.find((s) => s.label === 'PvE' && !s.empty);
    if (!S.onbSet && def) S.onbSet = def.set;
  } catch { S.housesError = 'Impossible de joindre Umbral Market. Vérifie ta connexion.'; }
  S.housesLoading = false; render();
}

// ---------- CD logic & sync ----------
function upsertCds(cds) { S.cds = cds; save(); render(); syncServer(); }
let syncTimer;
function syncServer() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    if (!S.notif) return;
    try {
      const reg = await navigator.serviceWorker?.ready;
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      await fetch(`api/devices/${S.deviceId}`, { method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subscription: sub ? sub.toJSON() : null, cds: S.cds }) });
    } catch (e) { console.warn('sync', e); }
  }, 400);
}
function b64ToBytes(b64) { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); }
async function enableNotifs() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    toast(isIos && !isStandalone ? 'Ajoute d’abord l’appli à l’écran d’accueil (Partager › Sur l’écran d’accueil).' : 'Ce navigateur ne gère pas les notifications.');
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications refusées. Tu peux les autoriser dans les réglages du téléphone.'); return; }
    const { vapidPublicKey } = await (await fetch('api/config')).json();
    if (!vapidPublicKey) throw new Error('no key');
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidPublicKey) }));
    const res = await fetch(`api/devices/${S.deviceId}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), cds: S.cds }) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    S.notif = true; save(); render(); toast('Notifications activées.');
  } catch (e) { console.warn(e); toast('Impossible d’activer les notifications pour le moment.'); }
}
async function disableNotifs() {
  S.notif = false; save(); render();
  try { const reg = await navigator.serviceWorker?.ready; await (await reg?.pushManager.getSubscription())?.unsubscribe(); } catch {}
  fetch(`api/devices/${S.deviceId}`, { method: 'DELETE' }).catch(() => {});
  toast('Notifications coupées.');
}
function readTime() {
  const v = (id, max) => Math.min(max, Math.max(0, parseInt(document.getElementById(id)?.value || '0', 10) || 0));
  return ((v('f-d', 9) * 24 + v('f-h', 23)) * 60 + v('f-m', 59)) * 60000;
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const k = el.dataset.k;
  switch (el.dataset.act) {
    case 'tab': S.tab = k; history.replaceState(null, '', k === 'cd' ? '#cd' : '#'); S.edit = false; render(); scrollTo(0, 0); break;
    case 'sel': S.sel = k; render(); break;
    case 'period': S.period = k; render(); break;
    case 'edit': S.edit = !S.edit; render(); break;
    case 'settings': S.sheet = 'settings'; renderSheet(); break;
    case 'close': S.sheet = null; renderSheet(); break;
    case 'add-cd': S.form = { perso: [...new Set(S.cds.map((c) => c.perso))][0] ?? null, kind: 'el', name: '' }; S.sheet = 'add'; renderSheet(); break;
    case 'f-perso': S.form.name = document.getElementById('f-name')?.value || S.form.name; S.form.perso = k === '' ? null : k; renderSheet(); break;
    case 'f-kind': S.form.name = document.getElementById('f-name')?.value || S.form.name; S.form.kind = k; renderSheet(); break;
    case 'create-cd': {
      const perso = S.form.perso ?? (document.getElementById('f-name')?.value || '').trim();
      if (!perso) { toast('Donne un nom au perso.'); document.getElementById('f-name')?.focus(); return; }
      const cd = { id: crypto.randomUUID(), perso: perso.slice(0, 40), kind: S.form.kind, readyAt: Date.now() + readTime() };
      S.sheet = null; upsertCds([...S.cds, cd]); toast(`${ITEMS[cd.kind].name} ajouté pour ${cd.perso}.`); break;
    }
    case 'edit-cd': S.sheet = { edit: el.dataset.id }; renderSheet(); break;
    case 'save-cd': { const id = S.sheet.edit; const t = readTime(); S.sheet = null; upsertCds(S.cds.map((c) => (c.id === id ? { ...c, readyAt: Date.now() + t } : c))); break; }
    case 'delete-cd': { const id = S.sheet.edit; S.sheet = null; upsertCds(S.cds.filter((c) => c.id !== id)); toast('CD supprimé.'); break; }
    case 'done': upsertCds(S.cds.map((c) => (c.id === el.dataset.id ? { ...c, readyAt: Date.now() + S.dur[c.kind] * H } : c))); toast(S.push === false ? 'CD relancé. Touche la cloche pour le rappel.' : 'CD relancé.'); break;
    case 'remind': downloadReminder(S.cds.find((c) => c.id === el.dataset.id)); break;
    case 'remind-edit': downloadReminder(S.cds.find((c) => c.id === S.sheet.edit)); break;
    case 'notif-on': enableNotifs(); break;
    case 'notif-off': disableNotifs(); break;
    case 'notif-test': fetch(`api/devices/${S.deviceId}/test`, { method: 'POST' }).then((r) => toast(r.ok ? 'Notification envoyée.' : 'Échec de l’envoi du test.')).catch(() => toast('Serveur injoignable.')); break;
    case 'change-server': S.sheet = null; S.server = null; S.onboarded = false; S.houses = null; S.onbSet = null; S.hist = {}; save(); render(); break;
    case 'onb-region': S.onbRegion = k; S.onbSet = null; S.houses = null; render(); break;
    case 'onb-set': S.onbSet = k; render(); break;
    case 'onb-faction': S.onbFaction = k; render(); break;
    case 'onb-next': {
      const set = S.houses.sets.find((s) => s.set === S.onbSet);
      S.server = { region: S.onbRegion, set: set.set, label: set.label, faction: S.onbFaction, house: set.houses[S.onbFaction] };
      if (S.cds.length) S.onboarded = true; // changing server later: skip the CD step
      save(); render(); scrollTo(0, 0); break;
    }
    case 'onb-done': S.onboarded = true; S.tab = S.cds.length ? 'cd' : 'actifs'; save(); render(); scrollTo(0, 0); if (S.cds.length && S.push && !S.notif) toast('Active les notifications pour être prévenu.'); break;
  }
});
document.addEventListener('change', (e) => {
  const q = e.target.dataset?.qty, d = e.target.dataset?.dur;
  if (q) { S.qty[q] = Math.max(0, Math.floor(Number(e.target.value) || 0)); save(); if (!S.edit) render(); }
  if (d) { S.dur[d] = Math.min(240, Math.max(1, Math.round(Number(e.target.value) || DEFAULT_DUR[d]))); save(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.sheet) { S.sheet = null; renderSheet(); } });
window.addEventListener('hashchange', () => { if (location.hash === '#cd' && S.onboarded) { S.tab = 'cd'; render(); } });

// Countdowns: refresh the CD texts every 30 s without touching open forms.
setInterval(() => {
  if (!S.onboarded || S.tab !== 'cd' || S.sheet) return;
  const crossed = S.cds.some((c) => { const el = document.querySelector(`[data-left="${c.id}"]`); return el && (c.readyAt <= Date.now()) !== (el.textContent === 'Prêt !'); });
  if (crossed) return render();
  for (const c of S.cds) { const el = document.querySelector(`[data-left="${c.id}"]`); if (el && c.readyAt > Date.now()) el.textContent = 'dans ' + fmtLeft(c.readyAt - Date.now()); }
}, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('sw', e));
// Is there a notification server behind this copy of the app? Without one, reminders go to the phone's calendar.
fetch('api/config').then((r) => (r.ok ? r.json() : null)).then((d) => { S.push = !!(d && d.vapidPublicKey); render(); }).catch(() => { S.push = false; render(); });
render();
if (S.notif) setTimeout(() => { if (S.push) syncServer(); }, 1500);
