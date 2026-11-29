/* Kestrel dispatch app: 3D map, bottom-sheet panels, live dispatch, Call-in Rush game, XP and badges.
 * Depends on solver.js (window.Kestrel) and scene3d.js (window.KestrelScene). */
(function () {
  'use strict';
  const K = window.Kestrel, KS = window.KestrelScene;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const T = K.minToTime;
  const nt = (x) => (x < -0.5 ? '−' : '') + 'NT$ ' + Math.abs(Math.round(x)).toLocaleString('en-US');
  const sgn = (x) => (x >= 0.5 ? '+' : x <= -0.5 ? '−' : '') + 'NT$ ' + Math.abs(Math.round(x)).toLocaleString('en-US');
  const int = (x) => Math.round(x).toLocaleString('en-US');
  const km1 = (x) => (Math.round(x * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const hrs = (min) => (min / 60).toFixed(1) + ' h';
  const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const isDesktop = () => window.matchMedia('(min-width: 1000px)').matches;
  const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
  const colorOf = (v) => COLORS[v % 8];
  const KIND = { scooter: ['Scooter', '機車'], van: ['Van', '廂型車'], truck: ['Truck', '貨車'] };
  const STORE = 'kestrel:v1', GSTORE = 'kestrel:game:v1';
  const MAX_VEHICLES = 16;

  // ------------------------------------------------------------ icons
  const svg = (vb, body, cls) => '<svg viewBox="' + vb + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (cls ? ' class="' + cls + '"' : '') + '>' + body + '</svg>';
  const IC = {
    overview: svg('0 0 24 24', '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4-5"/><circle cx="12" cy="15" r="1.4" fill="currentColor"/><path d="M4 19h16"/>'),
    routes: svg('0 0 24 24', '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8 18h6a4 4 0 0 0 0-8h-4a4 4 0 0 1 0-8h6" transform="translate(0 2)"/>'),
    live: svg('0 0 24 24', '<path d="M13 2 5 14h6l-1 8 8-12h-6l1-8z"/>'),
    badges: svg('0 0 24 24', '<circle cx="12" cy="9" r="5.5"/><path d="M8.5 13.5 7 22l5-2.5 5 2.5-1.5-8.5"/>'),
    setup: svg('0 0 24 24', '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
    play: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.2v11.6c0 .7.8 1.2 1.4.8l9-5.8a.9.9 0 0 0 0-1.6l-9-5.8C6.8 3 6 3.5 6 4.2z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="4" width="3.6" height="12" rx="1" fill="currentColor"/><rect x="11.4" y="4" width="3.6" height="12" rx="1" fill="currentColor"/></svg>',
    late: svg('0 0 12 12', '<circle cx="6" cy="6" r="4.6"/><path d="M6 3.4V6l1.8 1.2"/>'),
    ot: svg('0 0 12 12', '<path d="M6 1.6 11 10.4H1z"/><path d="M6 5v2.3"/>'),
    ok: svg('0 0 12 12', '<path d="M2.5 6.3 5 8.6 9.5 3.6"/>'),
    down: svg('0 0 12 12', '<path d="M6 2v8M2.8 6.8 6 10l3.2-3.2"/>'),
    up: svg('0 0 12 12', '<path d="M6 10V2M2.8 5.2 6 2l3.2 3.2"/>'),
    flame: svg('0 0 24 24', '<path d="M12 3c1 4 5 5.5 5 10.5a5 5 0 0 1-10 0c0-3 2-4 2.5-6.5 1 1 1.8 2 2 3.5 1-2 .8-4.5.5-7.5z" fill="currentColor" stroke="none"/>'),
    star: (on) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z" fill="' + (on ? '#ffc247' : 'rgba(255,255,255,0.15)') + '"/></svg>',
    scooter: svg('0 0 32 32', '<circle cx="8" cy="23" r="3.5"/><circle cx="24" cy="23" r="3.5"/><path d="M8 23h10l4-9h3M20 14l-2-5h-3"/><rect x="4" y="12" width="8" height="7" rx="1.5"/>'),
    van: svg('0 0 32 32', '<path d="M3 9h16v13H3zM19 13h5l5 5v4H19z"/><circle cx="9" cy="23" r="3"/><circle cx="23" cy="23" r="3"/>'),
    truck: svg('0 0 32 32', '<path d="M2 7h18v15H2zM20 12h5l5 5v5H20z"/><circle cx="7" cy="23" r="2.6"/><circle cx="14" cy="23" r="2.6"/><circle cx="25" cy="23" r="2.6"/>'),
    copy: svg('0 0 20 20', '<rect x="6" y="6" width="10" height="11" rx="2"/><path d="M4 13V4a1 1 0 0 1 1-1h8"/>'),
    target: svg('0 0 20 20', '<circle cx="10" cy="10" r="7"/><circle cx="10" cy="10" r="3"/><path d="M10 1v3M10 16v3M1 10h3M16 10h3"/>'),
    spark: svg('0 0 20 20', '<path d="M10 2v4M10 14v4M2 10h4M14 10h4M4.5 4.5l2.5 2.5M13 13l2.5 2.5M15.5 4.5 13 7M7 13l-2.5 2.5"/>'),
  };
  const BADGE_ICON = {
    route: '<circle cx="7" cy="17" r="2.2"/><circle cx="17" cy="7" r="2.2"/><path d="M7 14.8C7 10 17 14 17 9.2"/>',
    clock: '<circle cx="12" cy="12" r="7"/><path d="M12 8v4l3 2"/>',
    parking: '<rect x="5" y="4" width="14" height="16" rx="3"/><path d="M10 16V8h3a2.5 2.5 0 0 1 0 5h-3"/>',
    leaf: '<path d="M5 19c0-8 6-14 14-14 0 8-6 14-14 14z"/><path d="M5 19l7-7"/>',
    play: '<path d="M8 5.5v13l10-6.5z"/>',
    phone: '<path d="M7 4h3l1.5 4-2 1.3a10 10 0 0 0 5.2 5.2l1.3-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 5 6a2 2 0 0 1 2-2z"/>',
    target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r=".6"/>',
    flame: '<path d="M12 3.5c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2.4-6.3 1 1 1.6 2 1.8 3.3 1-2 1-4.2.8-7z"/>',
    trophy: '<path d="M8 4h8v4.5a4 4 0 0 1-8 0V4zM8 6H5a3 3 0 0 0 3 3.5M16 6h3a3 3 0 0 1-3 3.5M12 12.5V16M9 20h6M10 16h4v4h-4z"/>',
    sliders: '<path d="M5 7h7M16 7h3M5 12h2M11 12h8M5 17h9M18 17h1"/><circle cx="14" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="16" cy="17" r="2"/>',
    upload: '<path d="M12 15V5M8 9l4-4 4 4M5 15v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3"/>',
    star: '<path d="M12 4l2.4 5 5.4.7-4 3.7 1 5.4-4.8-2.6-4.8 2.6 1-5.4-4-3.7 5.4-.7z"/>',
  };
  const BADGES = [
    { id: 'first-plan', name: 'First plan', desc: 'Kestrel planned a full day', icon: 'route' },
    { id: 'zero-late', name: 'Zero late', desc: 'Every stop inside its window', icon: 'clock' },
    { id: 'parked', name: 'Parked & paid', desc: '2+ vehicles stay home', icon: 'parking' },
    { id: 'green', name: 'Green fleet', desc: 'CO₂ down 30% or more', icon: 'leaf' },
    { id: 'replay', name: 'Full replay', desc: 'Watch a whole day play out', icon: 'play' },
    { id: 'callin-3', name: 'Call-in hero', desc: 'Assign 3 live call-ins', icon: 'phone' },
    { id: 'perfect', name: 'Perfect pick', desc: 'Match Kestrel in Call-in Rush', icon: 'target' },
    { id: 'hat-trick', name: 'Hat-trick', desc: '3 perfect picks in a row', icon: 'flame' },
    { id: 'beat-rule', name: 'Beat the rule', desc: 'Save NT$ 300 vs nearest driver', icon: 'trophy' },
    { id: 'three-star', name: 'Three stars', desc: 'Top grade in Call-in Rush', icon: 'star' },
    { id: 'tuner', name: 'Tuner', desc: 'Change fleet or costs, re-plan', icon: 'sliders' },
    { id: 'own-data', name: 'Own data', desc: 'Load your own CSV', icon: 'upload' },
  ];
  const LEVELS = [[0, 'Harbor rookie'], [250, 'Route runner'], [700, 'Load master'], [1400, 'Shift captain'], [2400, 'Fleet strategist'], [4000, 'Harbor master']];

  function medal(icon, on, size) {
    return '<svg viewBox="0 0 64 64" width="' + (size || 64) + '" height="' + (size || 64) + '" aria-hidden="true">' +
      '<path d="M32 3 57 17.5v29L32 61 7 46.5v-29z" fill="url(#' + (on ? 'mg-gold' : 'mg-slate') + ')"/>' +
      '<path d="M32 3 57 17.5v29L32 61 7 46.5v-29z" fill="none" stroke="url(#mg-edge)" stroke-width="2"/>' +
      '<path d="M32 10 51 21v22L32 54 13 43V21z" fill="url(#' + (on ? 'mg-gold-in' : 'mg-slate-in') + ')"/>' +
      '<path d="M7 17.5 32 3l25 14.5L32 26z" fill="rgba(255,255,255,0.18)"/>' +
      '<g transform="translate(20 20)" fill="none" stroke="' + (on ? '#3a2300' : '#c6d3df') + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + BADGE_ICON[icon] + '</g></svg>';
  }
  function injectDefs() {
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    d.innerHTML = '<svg aria-hidden="true"><defs>' +
      '<linearGradient id="mg-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset=".55" stop-color="#ffb32e"/><stop offset="1" stop-color="#d9740a"/></linearGradient>' +
      '<linearGradient id="mg-gold-in" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd25e"/><stop offset="1" stop-color="#f29a14"/></linearGradient>' +
      '<linearGradient id="mg-slate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b7186"/><stop offset="1" stop-color="#26394b"/></linearGradient>' +
      '<linearGradient id="mg-slate-in" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d5367"/><stop offset="1" stop-color="#22344a"/></linearGradient>' +
      '<linearGradient id="mg-edge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6d6"/><stop offset="1" stop-color="rgba(255,255,255,0.1)"/></linearGradient>' +
      '</defs></svg>';
    document.body.appendChild(d);
  }

  // ------------------------------------------------------------ state
  const state = {
    problem: null, model: null, baseSeqs: null, before: null, after: null, details: null,
    view: 'after', tab: 'overview', sel: -1, sheet: 'peek',
    runToken: 0, running: false, runs: 0, status: '', isSample: true, notices: [], draft: null,
    time: null, playing: null, ignoreClick: false,
    live: { adding: false, pending: null, opts: null, log: [], counter: 0 },
  };
  let rush = null;
  let scene = null;

  // ------------------------------------------------------------- game
  function loadGame() {
    try { const g = JSON.parse(localStorage.getItem(GSTORE) || 'null'); if (g && typeof g.xp === 'number') return Object.assign({ badges: {}, rushBest: 0, callins: 0, rushPlays: 0, seen: 0 }, g); } catch (e) { /* ignore */ }
    return { xp: 0, badges: {}, rushBest: 0, callins: 0, rushPlays: 0, seen: 0 };
  }
  const game = loadGame();
  function saveGame() { try { localStorage.setItem(GSTORE, JSON.stringify(game)); } catch (e) { /* ignore */ } }
  function levelOf(xp) {
    let i = 0; while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1][0]) i++;
    const lo = LEVELS[i][0], hi = i + 1 < LEVELS.length ? LEVELS[i + 1][0] : lo + 2000;
    return { n: i + 1, name: LEVELS[i][1], frac: Math.min(1, (xp - lo) / (hi - lo)), next: hi - xp, max: i + 1 === LEVELS.length };
  }
  function addXP(n, why) {
    if (!n) return;
    const before = levelOf(game.xp).n;
    game.xp += n; saveGame();
    const L = levelOf(game.xp);
    if (L.n > before) {
      toast({ icon: levelRing(L, 44), title: 'Level ' + L.n + ' · ' + L.name, sub: 'Promoted', xp: null });
      confetti();
    } else if (why) toast({ icon: '<span class="xp" style="font:800 15px var(--f-display)">+' + n + '</span>', title: why, sub: 'XP earned', small: true });
    renderHUD();
  }
  function unlock(id) {
    if (game.badges[id]) return;
    const b = BADGES.find((x) => x.id === id); if (!b) return;
    game.badges[id] = Date.now(); saveGame();
    toast({ icon: medal(b.icon, true, 44), title: 'Badge unlocked · ' + b.name, sub: b.desc, xp: 100 });
    confetti();
    game.xp += 100; saveGame();
    renderHUD(); renderTabs();
    if (state.tab === 'badges') renderPane();
  }
  function checkPlanBadges() {
    const m = state.model, A = K.planSummary(m, state.after), B = state.before && K.planSummary(m, state.before);
    unlock('first-plan');
    if (A.lateCount === 0 && A.stops > 0 && !A.unassigned) unlock('zero-late');
    if (B && B.vehiclesUsed - A.vehiclesUsed >= 2) unlock('parked');
    if (B && B.co2 > 0 && A.co2 <= 0.7 * B.co2) unlock('green');
  }
  function levelRing(L, size) {
    const r = 15, c = 2 * Math.PI * r;
    return '<svg viewBox="0 0 36 36" width="' + size + '" height="' + size + '" aria-hidden="true"><circle cx="18" cy="18" r="' + r + '" fill="rgba(255,194,71,0.12)" stroke="rgba(255,255,255,0.12)" stroke-width="3"/>' +
      '<circle cx="18" cy="18" r="' + r + '" fill="none" stroke="#ffc247" stroke-width="3" stroke-linecap="round" stroke-dasharray="' + (c * L.frac).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 18 18)"/>' +
      '<text x="18" y="22.5" text-anchor="middle" font-family="Unbounded, sans-serif" font-weight="800" font-size="12" fill="#ffc247">' + L.n + '</text></svg>';
  }

  // ---------------------------------------------------------- toasts
  const toastQ = [];
  let toastBusy = 0;
  function toast(t) { toastQ.push(t); pumpToasts(); }
  function pumpToasts() {
    if (toastBusy >= 1 || !toastQ.length) return;
    const t = toastQ.shift();
    toastBusy++;
    const e = document.createElement('div');
    e.className = 'toast glass';
    e.innerHTML = '<div style="display:grid;place-items:center">' + t.icon + '</div><div><b>' + esc(t.title) + '</b><span>' + esc(t.sub || '') +
      (t.xp ? ' · <span class="xp">+' + t.xp + ' XP</span>' : '') + '</span></div>';
    $('#toasts').appendChild(e);
    setTimeout(() => { e.classList.add('out'); setTimeout(() => { e.remove(); toastBusy--; pumpToasts(); }, 360); }, t.small ? 1700 : 2600);
  }

  // -------------------------------------------------------- confetti
  const parts = [];
  let fxRunning = false;
  let lastConfetti = 0;
  function confetti(x, y, n) {
    if (reduced() || performance.now() - lastConfetti < 2500) return;
    lastConfetti = performance.now();
    const c = $('#fx'), app = $('#app').getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(app.width * dpr)) { c.width = Math.round(app.width * dpr); c.height = Math.round(app.height * dpr); }
    x = x == null ? app.width / 2 : x; y = y == null ? 90 : y;
    const cols = ['#ffc247', '#ff9f1c', '#fff1c9'].concat(COLORS);
    for (let i = 0; i < (n || 90); i++) {
      const a = Math.random() * Math.PI * 2, s = 3 + Math.random() * 7;
      parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 5, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.4,
        w: 4 + Math.random() * 5, h: 6 + Math.random() * 8, c: cols[i % cols.length], life: 1 });
    }
    if (!fxRunning) { fxRunning = true; requestAnimationFrame(fxStep); }
  }
  function fxStep() {
    const c = $('#fx'), g = c.getContext('2d'), dpr = c.width / Math.max(1, c.clientWidth);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.vy += 0.22; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life -= 0.009;
      if (p.life <= 0 || p.y > c.clientHeight + 20) { parts.splice(i, 1); continue; }
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.globalAlpha = Math.min(1, p.life * 2);
      g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2))); g.restore();
    }
    if (parts.length) requestAnimationFrame(fxStep); else { fxRunning = false; g.clearRect(0, 0, c.width, c.height); }
  }

  // ---------------------------------------------------------- storage
  function save() {
    try {
      const p = state.problem, keep = p.stops.filter((s) => !s.live), n = keep.length;
      let seqs = null;
      if (state.baseSeqs) { seqs = {}; for (const k of Object.keys(state.baseSeqs)) seqs[k] = state.baseSeqs[k].filter((x) => x <= n); }
      localStorage.setItem(STORE, JSON.stringify({ v: 1, isSample: state.isSample, problem: Object.assign({}, p, { stops: keep }), baseSeqs: seqs }));
    } catch (e) { /* ignore */ }
  }
  function restore() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (!d || d.v !== 1 || !d.problem || !Array.isArray(d.problem.stops) || !d.problem.stops.length || !Array.isArray(d.problem.vehicles)) return false;
      state.problem = d.problem; state.baseSeqs = d.baseSeqs || null; state.isSample = !!d.isSample;
      return true;
    } catch (e) { return false; }
  }
  function forget() { try { localStorage.removeItem(STORE); } catch (e) { /* ignore */ } }

  // ------------------------------------------- streets (Kestrel website only)
  // Inside claude.ai the page cannot reach OpenStreetMap, so the map keeps straight lines × road factor there.
  const HOSTED = !!window.KESTREL_HOSTED;
  const roads = { worker: null, ready: false, loading: false, stage: '', error: '', D: null, N: 0, bbox: '', paths: new Map(), pending: new Set(), seq: 0, calls: new Map(), segs: null, cls: null, waiting: false, info: null };
  function roadsCall(msg) {
    return new Promise((resolve, reject) => {
      const id = ++roads.seq;
      roads.calls.set(id, { resolve, reject });
      roads.worker.postMessage(Object.assign({ id }, msg));
    });
  }
  function initRoadsWorker() {
    if (roads.worker) return true;
    try { roads.worker = new Worker('roadsworker.js'); } catch (e) { roads.error = 'The street engine could not start in this browser.'; return false; }
    roads.worker.onmessage = (ev) => {
      const d = ev.data || {};
      if (d.type === 'progress') { roads.stage = d.stage; renderRoadsStatus(); return; }
      const c = roads.calls.get(d.id); if (!c) return;
      roads.calls.delete(d.id);
      if (d.type === 'error') c.reject(new Error(d.message)); else c.resolve(d);
    };
    roads.worker.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); roads.error = 'The street engine stopped.'; roads.calls.forEach((c) => c.reject(new Error(roads.error))); roads.calls.clear(); };
    return true;
  }
  const allPts = (p) => [[p.depot.lat, p.depot.lng]].concat(p.stops.map((x) => [x.lat, x.lng]));
  function bboxOf(p) {
    const a = allPts(p), pad = 0.01;
    const lat = a.map((x) => x[0]), lng = a.map((x) => x[1]);
    return { s: Math.min(...lat) - pad, n: Math.max(...lat) + pad, w: Math.min(...lng) - pad, e: Math.max(...lng) + pad };
  }
  const bboxKey = (b) => [b.s, b.w, b.n, b.e].map((x) => x.toFixed(2)).join(',');
  const sigOf = (p) => allPts(p).map((x) => (+x[0]).toFixed(5) + ',' + (+x[1]).toFixed(5)).join(';');
  function roadKm(p) { return roads.ready && roads.D && roads.N === p.stops.length + 1 && roads.sig === sigOf(p) ? roads.D : null; }
  function renderRoadsStatus() {
    const e = $('#roads-status');
    if (e) e.textContent = roadsText();
  }
  function roadsText() {
    if (!HOSTED) return '';
    if (roads.loading) return (roads.stage || 'Loading streets') + '…';
    if (roads.error) return 'Streets unavailable (' + roads.error + '). Using straight lines × road factor.';
    if (roads.ready) return 'Road distances on real streets · one-way streets respected · map data © OpenStreetMap contributors';
    return '';
  }
  async function loadRoads(force) {
    if (!HOSTED || roads.loading) return;
    const b = bboxOf(state.problem), key = bboxKey(b);
    if (roads.ready && roads.bbox === key && !force) { scene.setRoads(roads.segs, roads.cls); return applyRoadMatrix(); }
    if (!initRoadsWorker()) { renderRoadsStatus(); return; }
    roads.loading = true; roads.error = ''; roads.ready = false; roads.D = null; roads.stage = 'Loading streets';
    renderRoadsStatus();
    try {
      const r = await roadsCall({ type: 'load', bbox: b, overpass: window.KESTREL_OVERPASS || null });
      roads.segs = r.segs; roads.cls = r.cls; roads.info = r; roads.bbox = key; roads.ready = true;
      scene.setRoads(r.segs, r.cls);
      roads.loading = false;
      await applyRoadMatrix();
    } catch (e) { roads.error = e.message; roads.loading = false; }
    renderRoadsStatus();
  }
  async function applyRoadMatrix() {
    const p = state.problem;
    roads.stage = 'Measuring road distances between ' + (p.stops.length + 1) + ' places';
    roads.loading = true; renderRoadsStatus();
    try {
      const r = await roadsCall({ type: 'matrix', points: allPts(p), circuity: p.settings && p.settings.circuity || 1.3 });
      if (p !== state.problem) { roads.loading = false; return; }
      roads.D = r.D; roads.N = p.stops.length + 1; roads.sig = sigOf(p); roads.paths.clear();
      const m = K.buildModel(p, roads.D);
      state.model = m;
      state.after = clearLocks(K.attach(m, state.after));
      if (state.before) state.before = K.attach(m, state.before);
      roads.loading = false;
      renderAll();
      optimize({ award: false });
    } catch (e) { roads.error = e.message; roads.loading = false; }
    renderRoadsStatus();
  }
  async function extendKm(p2, D0) {
    if (!roads.ready || !D0) return null;
    try { const r = await roadsCall({ type: 'extend', points: allPts(p2), D: D0, circuity: p2.settings && p2.settings.circuity || 1.3 }); return r.D; }
    catch (e) { return null; }
  }
  const pkey = (m, a, b) => m.lat[a].toFixed(5) + ',' + m.lng[a].toFixed(5) + '>' + m.lat[b].toFixed(5) + ',' + m.lng[b].toFixed(5);
  function pathFnFor(m) { return roads.ready ? (a, b) => roads.paths.get(pkey(m, a, b)) || null : null; }
  async function requestPaths(m, sol) {
    if (!roads.ready || roads.waiting) return;
    const pairs = [], keys = [];
    sol.routes.forEach((r) => {
      const nodes = [0].concat(r, [0]);
      for (let i = 0; i + 1 < nodes.length; i++) {
        const k = pkey(m, nodes[i], nodes[i + 1]);
        if (roads.paths.has(k) || roads.pending.has(k)) continue;
        roads.pending.add(k); keys.push(k);
        pairs.push([m.lat[nodes[i]], m.lng[nodes[i]], m.lat[nodes[i + 1]], m.lng[nodes[i + 1]]]);
      }
    });
    if (!pairs.length) return;
    roads.waiting = true;
    try { const r = await roadsCall({ type: 'paths', pairs }); r.paths.forEach((pth, i) => roads.paths.set(keys[i], pth)); } catch (e) { keys.forEach((k) => roads.paths.set(k, null)); }
    keys.forEach((k) => roads.pending.delete(k));
    roads.waiting = false;
    pushPlan(false);
  }

  // ------------------------------------------- live GPS fleet (Kestrel website only)
  const FSTORE = 'kestrel:fleet:v1';
  const fleet = { room: null, key: null, link: null, status: 'off', relay: '', pos: {}, stat: {}, sentAt: null, qr: -1, timer: null };
  const LIVE_OK = () => HOSTED && !!window.KestrelLive && window.KestrelLive.supported();
  const vidOf = (veh) => String(veh.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
  function fleetLoad() { try { const f = JSON.parse(localStorage.getItem(FSTORE) || 'null'); if (f && f.room && f.key) { fleet.room = f.room; fleet.key = f.key; } } catch (e) { /* ignore */ } }
  function fleetSave() { try { if (fleet.room) localStorage.setItem(FSTORE, JSON.stringify({ room: fleet.room, key: fleet.key })); else localStorage.removeItem(FSTORE); } catch (e) { /* ignore */ } }
  async function fleetConnect() {
    if (!LIVE_OK() || !fleet.room || fleet.link) return;
    fleet.status = 'connecting'; renderFleet();
    try {
      fleet.link = await window.KestrelLive.connect({ room: fleet.room, key: fleet.key, brokers: window.KESTREL_BROKERS,
        onStatus: (s, url) => { fleet.status = s; fleet.relay = String(url || '').replace(/^wss?:\/\//, '').replace(/[:/].*$/, ''); renderFleet(); },
        onMessage: (kind, vid, data) => {
          if (kind === 'pos' && data && isFinite(data.lat) && isFinite(data.lng)) fleet.pos[vid] = data;
          else if (kind === 'stat' && data) fleet.stat[vid] = data;
          scheduleFleetPaint();
        } });
      fleet.link.subscribe('pos', '+'); fleet.link.subscribe('stat', '+');
    } catch (e) { fleet.status = 'offline'; fleet.err = e.message; renderFleet(); }
  }
  let fleetPaintT = null;
  function scheduleFleetPaint() { if (fleetPaintT) return; fleetPaintT = setTimeout(() => { fleetPaintT = null; paintFleet(); renderFleet(); }, 400); }
  function paintFleet() {
    const m = state.details ? state.details.m : state.model;
    const live = {}, done = new Set(), idToNode = new Map();
    m.problem.stops.forEach((x, i) => idToNode.set(String(x.id), i + 1));
    m.vehicles.forEach((veh, v) => {
      const vid = vidOf(veh), p = fleet.pos[vid];
      if (p && Date.now() - p.t < 20 * 60 * 1000) live[v] = { lat: p.lat, lng: p.lng, hdg: p.hdg };
      const st = fleet.stat[vid];
      if (st && st.done) Object.keys(st.done).forEach((sid) => { const n = idToNode.get(sid); if (n && st.done[sid] && st.done[sid].t) done.add(n); });
    });
    scene.setLive(Object.keys(live).length ? live : null);
    scene.setDone(done);
    const nLive = Object.keys(live).length;
    $('#tag').textContent = nLive ? 'Live · ' + nLive + ' driver' + (nLive > 1 ? 's' : '') + ' on GPS' : (state.isSample ? 'Sample day · Kaohsiung 高雄' : 'Your data · ' + state.problem.stops.filter((x) => !x.live).length + ' stops');
  }
  function driverBase() { return new URL('driver.html', location.href.split('#')[0]).href; }
  function driverLinkFor(veh) { return window.KestrelLive.driverLink(driverBase(), fleet.room, fleet.key, vidOf(veh)); }
  async function fleetSend() {
    if (!fleet.link || !fleet.link.online) { toast({ icon: medal('phone', false, 44), title: 'Not connected yet', sub: 'Wait for the relay to show Online, then send again' }); return; }
    const m = state.model, det = state.after.routes.map((r, v) => K.routeDetail(m, v, r)), version = String(Date.now());
    let n = 0;
    for (let v = 0; v < m.vehicles.length; v++) {
      const veh = m.vehicles[v], d = det[v];
      const stops = d.schedule.filter((e) => e.node).map((e) => { const x = m.problem.stops[e.node - 1]; return { id: String(x.id), name: x.name, lat: x.lat, lng: x.lng, kg: x.kg, type: x.type, tws: x.twStart, twe: x.twEnd, eta: e.start }; });
      await fleet.link.publish('run', vidOf(veh), { version, vehicle: { id: veh.id, name: veh.name, kind: veh.kind }, depot: state.problem.depot, stops, sent: Date.now() }, true);
      if (stops.length) n++;
    }
    fleet.sentAt = Date.now();
    toast({ icon: medal('route', true, 44), title: 'Plan sent to ' + n + ' drivers', sub: 'Their run sheets update in a few seconds', small: true });
    renderFleet();
  }
  function renderFleet() { const e = $('#fleet-card'); if (e) e.outerHTML = fleetCard(); }
  function fleetCard() {
    if (!HOSTED || !window.KestrelLive) {
      return '<div class="card" id="fleet-card"><div class="between"><div class="h2">Live GPS fleet</div><span class="chip neutral">Website only</span></div>' +
        '<p class="small muted">Drivers\' phones send live positions to the Kestrel website. Pages inside claude.ai are not allowed to read a phone\'s location or open a live connection, so this part runs only on the website version.</p></div>';
    }
    if (!window.KestrelLive.supported()) return '<div class="card" id="fleet-card"><div class="h2">Live GPS fleet</div><p class="small muted">This browser is missing WebCrypto or WebSockets, or the page is not on https.</p></div>';
    if (!fleet.room) {
      return '<div class="card" id="fleet-card"><div class="between"><div class="h2">Live GPS fleet</div><span class="chip neutral">Off</span></div>' +
        '<p class="small muted">Give each driver a private link. Their phone shows the run sheet, sends GPS, and taps stops done. Everything is encrypted on the phone; the key exists only inside your links.</p>' +
        '<button type="button" class="btn gold wide" data-act="fleet-start">Start live fleet</button></div>';
    }
    const m = state.model, used = state.after.routes.map((r, v) => v).filter((v) => state.after.routes[v].length);
    const pill = fleet.status === 'online' ? '<span class="chip good">' + IC.ok + 'Online · ' + esc(fleet.relay) + '</span>' : fleet.status === 'offline' ? '<span class="chip bad">Offline</span>' : '<span class="chip warn">Connecting…</span>';
    const rows = used.map((v) => {
      const veh = m.vehicles[v], vid = vidOf(veh), p = fleet.pos[vid], st = fleet.stat[vid];
      const age = p ? Math.round((Date.now() - p.t) / 60000) : null;
      const gps = p ? (age <= 1 ? 'GPS now' : 'GPS ' + age + ' min ago') + ' · ±' + p.acc + ' m' : 'no GPS yet';
      const total = state.after.routes[v].filter((x) => x).length;
      const done = st && st.done ? Object.keys(st.done).filter((k) => k.indexOf(':') < 0).length : 0;
      return '<div class="fleetrow" style="--c:' + colorOf(v) + '"><i></i><div><b>' + esc(veh.name) + '</b><div class="small muted">' + gps + ' · ' + done + '/' + total + ' done</div></div>' +
        '<div class="row"><button type="button" class="btn small" data-act="fleet-copy" data-v="' + v + '">' + IC.copy + ' Link</button>' +
        (window.qrcode ? '<button type="button" class="btn small" data-act="fleet-qr" data-v="' + v + '" aria-pressed="' + (fleet.qr === v) + '">QR</button>' : '') + '</div>' +
        (fleet.qr === v ? '<div class="qr">' + qrSvg(driverLinkFor(veh)) + '<span class="small muted">Scan with the driver\'s phone camera</span></div>' : '') +
        '<div class="copybox" id="copy-fallback-fleet-' + v + '" hidden></div></div>';
    }).join('');
    return '<div class="card" id="fleet-card"><div class="between"><div class="h2">Live GPS fleet</div>' + pill + '</div>' +
      '<div class="row"><button type="button" class="btn gold" data-act="fleet-send">Send today\'s plan to drivers</button>' +
      (fleet.sentAt ? '<span class="small muted">Sent ' + new Date(fleet.sentAt).toTimeString().slice(0, 5) + '</span>' : '') + '</div>' +
      '<div class="fleetlist">' + rows + '</div>' +
      '<p class="small muted">Free public relay, best effort, no uptime guarantee. Messages are AES-256 encrypted on each device. Phones pause GPS when the screen locks, so drivers keep the page open.</p>' +
      '<button type="button" class="btn small" data-act="fleet-end">Stop live fleet</button></div>';
  }
  function qrSvg(text) {
    try { const q = window.qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag(4, 2); } catch (e) { return ''; }
  }

  // ------------------------------------------------------------ model
  function seqsFromSol(p, sol) { const o = {}; sol.routes.forEach((r, v) => { o[p.vehicles[v].id] = r.filter((x) => x > 0); }); return o; }
  function clearLocks(sol) { sol.locked.fill(0); sol.pin.fill(-1); return sol; }
  function setSample() {
    const p = K.sampleProblem();
    state.problem = p; state.isSample = true;
    const m = K.buildModel(p);
    state.baseSeqs = seqsFromSol(p, K.manualDispatch(m, p.territory, p.bulkyVehicle, p.backupVehicle));
  }
  function rebuild() {
    state.runToken++;
    cancelSearch(); state.running = false;
    stopPlay(); endRush(true);
    const m = K.buildModel(state.problem, roadKm(state.problem));
    state.model = m;
    state.before = state.baseSeqs ? K.routesFromSequences(m, m.vehicles.map((v) => state.baseSeqs[v.id] || [])) : null;
    state.after = K.construct(m);
    if (!state.before) state.view = 'after';
    state.sel = -1; state.draft = null; state.time = null;
    state.live = { adding: false, pending: null, opts: null, log: [], counter: 0 };
    scene.setGeo(m, state.problem.zones || null);
    scene.setBeacon(null); scene.setPreview(null);
    if (HOSTED) {
      if (roads.ready && roads.bbox === bboxKey(bboxOf(state.problem))) {
        scene.setRoads(roads.segs, roads.cls);
        if (!roadKm(state.problem)) setTimeout(() => applyRoadMatrix(), 0);
      } else { roads.ready = false; roads.D = null; roads.paths.clear(); setTimeout(() => loadRoads(), 0); }
    }
  }
  function codeOf(m, v) {
    const veh = m.vehicles[v], id = String(veh.id || '');
    if (id.length <= 3) return id;
    return (veh.name || id).split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || 'V' + (v + 1);
  }
  function current() {
    if (rush && rush.active) return { m: rush.m, sol: rush.sol, kind: 'rush' };
    if (state.view === 'before' && state.before) return { m: state.model, sol: state.before, kind: 'before' };
    return { m: state.model, sol: state.after, kind: 'after' };
  }
  function pushPlan(fade) {
    const c = current();
    const det = c.sol.routes.map((r, v) => K.routeDetail(c.m, v, r));
    const assign = new Map();
    det.forEach((d, v) => d.schedule.forEach((e) => { if (e.node) assign.set(e.node, { v, e }); }));
    state.details = { m: c.m, sol: c.sol, det, assign };
    scene.setPlan(c.m, c.sol, det, c.m.vehicles.map((_, v) => colorOf(v)), c.m.vehicles.map((v) => v.kind), { fade, codes: c.m.vehicles.map((_, v) => codeOf(c.m, v)), paths: pathFnFor(c.m) });
    if (roads.ready) requestPaths(c.m, c.sol);
    if (fleet.room) paintFleet();
    scene.setTime(state.time);
    scene.setSelected(state.sel);
    renderTimelineStat();
  }

  // -------------------------------------------------------- optimize
  // The search runs in a Web Worker so the 3D map keeps its frame rate; main-thread fallback if workers are unavailable.
  const frame = () => new Promise((res) => setTimeout(res, 0));
  let worker = null, workerOK = typeof Worker !== 'undefined', active = null, runSeq = 0;
  const plainSol = (s) => ({ routes: s.routes, locked: s.locked, pin: Array.from(s.pin), unassigned: s.unassigned });
  const fromPlain = (m, s) => K.attach(m, { routes: s.routes, locked: s.locked, pin: Int16Array.from(s.pin), unassigned: s.unassigned, rc: [], total: 0 });
  function cancelSearch() {
    if (!active) return;
    const a = active; active = null;
    if (a.worker) { a.worker.terminate(); if (worker === a.worker) worker = null; }
    a.cancelled = true;
    a.resolve(null);
  }
  async function mainThreadSearch(m, init, o, onProgress, run) {
    const search = K.createSearch(m, init, { seed: o.seed, iterations: o.iterations });
    const t0 = performance.now();
    let lastPaint = t0, el = 0;
    for (;;) {
      const r = search.step(15);
      el = performance.now() - t0;
      if (r.done || el > o.budgetMs) break;
      const now = performance.now();
      onProgress(Math.min(1, Math.max(r.iter / o.iterations, el / o.budgetMs)), now - lastPaint > 900 ? search.best : null);
      if (now - lastPaint > 900) lastPaint = now;
      await frame();
      if (run.cancelled) return null;
    }
    return { best: search.best, iter: search.iter, ms: el };
  }
  function runSearch(m, init, o, onProgress) {
    cancelSearch();
    return new Promise((resolve) => {
      const run = { resolve, cancelled: false, worker: null };
      active = run;
      const finish = (v) => { if (active === run) active = null; if (!run.cancelled) resolve(v); };
      const fallback = () => { run.worker = null; mainThreadSearch(m, init, o, onProgress, run).then(finish); };
      if (workerOK) {
        try { if (!worker) worker = new Worker('worker.js'); } catch (e) { workerOK = false; worker = null; }
      }
      if (!workerOK || !worker) { fallback(); return; }
      const w = worker, id = ++runSeq;
      run.worker = w;
      let started = false;
      const guard = setTimeout(() => { if (!started && !run.cancelled) { workerOK = false; w.terminate(); worker = null; fallback(); } }, 4000);
      w.onmessage = (ev) => {
        const d = ev.data;
        if (!d || d.id !== id || run.cancelled) return;
        started = true;
        if (d.type === 'progress') onProgress(d.frac, d.best ? fromPlain(m, d.best) : null);
        else if (d.type === 'done') { clearTimeout(guard); finish({ best: fromPlain(m, d.best), iter: d.iter, ms: d.ms }); }
      };
      w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); clearTimeout(guard); workerOK = false; worker = null; if (!run.cancelled) fallback(); };
      try {
        w.postMessage({ type: 'run', id, problem: m.problem, roadKm: m.roads ? m.dist : null, init: plainSol(init), iterations: o.iterations, budgetMs: o.budgetMs, seed: o.seed });
      } catch (e) { clearTimeout(guard); workerOK = false; fallback(); }
    });
  }
  async function optimize(opts) {
    opts = opts || {};
    const token = ++state.runToken, m = state.model;
    const prevOp = K.planSummary(m, state.after).opCost;
    state.running = true; setRunning(true);
    const init = opts.from || clearLocks(K.attach(m, state.after));
    const o = { iterations: opts.iterations || 3000, budgetMs: opts.budgetMs || 2600, seed: opts.seed == null ? 7 + state.runs * 101 : opts.seed };
    state.runs++;
    const res = await runSearch(m, init, o, (frac, best) => {
      if (token !== state.runToken) return;
      setProgress(frac);
      if (best) { state.after = best; renderResults(false); }
    });
    if (token !== state.runToken) return null;
    state.running = false; setRunning(false); setProgress(0);
    if (!res) return null;
    state.after = res.best;
    state.status = int(res.iter) + ' plans tested in ' + (res.ms / 1000).toFixed(1) + ' s';
    renderResults(true);
    const gain = prevOp - K.planSummary(m, state.after).opCost;
    if (opts.award && gain > 1) addXP(Math.min(150, 20 + Math.round(gain / 25)), 'Cheaper plan: ' + nt(gain) + ' a day');
    checkPlanBadges();
    return res.best;
  }
  function setRunning(on) { $$('[data-act="run"]').forEach((b) => { b.disabled = on; b.innerHTML = on ? IC.spark + ' Optimizing…' : IC.spark + ' Re-optimize'; }); }
  function setProgress(f) { $('#optbar i').style.width = (f * 100).toFixed(1) + '%'; }

  // --------------------------------------------------------- render
  function renderAll() { renderHUD(); renderTabs(); renderPane(); renderPlanSwitch(); pushPlan(true); renderTimeline(); }
  function renderResults(fade) {
    pushPlan(fade);
    renderHUD(); renderPlanSwitch();
    if (state.tab !== 'setup') renderPane();
  }

  let coinShown = 0, coinTween = null;
  function renderHUD() {
    const L = levelOf(game.xp);
    $('#levelbtn').innerHTML = levelRing(L, 34) + '<span class="lv-txt"><b>' + esc(L.name) + '</b><span class="xpbar"><i style="width:' + (L.frac * 100).toFixed(0) + '%"></i></span></span>';
    $('#levelbtn').setAttribute('aria-label', 'Level ' + L.n + ', ' + L.name + ', ' + game.xp + ' XP. Open badges');
    $('#tag').textContent = state.isSample ? 'Sample day · Kaohsiung 高雄' : 'Your data · ' + state.problem.stops.filter((s) => !s.live).length + ' stops';
    const m = state.model;
    let target = 0, label = 'Saved / month';
    if (state.before) target = (K.planSummary(m, state.before).opCost - K.planSummary(m, state.after).opCost) * m.settings.workDaysPerMonth;
    else { target = K.planSummary(m, state.after).opCost; label = 'Cost / day'; }
    $('#coin .lbl2').textContent = label;
    const from = coinShown, t0 = performance.now();
    cancelAnimationFrame(coinTween);
    const step = (now) => {
      const f = reduced() ? 1 : Math.min(1, (now - t0) / 900), e = 1 - Math.pow(1 - f, 3);
      coinShown = from + (target - from) * e;
      $('#coin-val').textContent = nt(coinShown);
      if (f < 1) coinTween = requestAnimationFrame(step);
    };
    coinTween = requestAnimationFrame(step);
  }
  function renderPlanSwitch() {
    const b = $('#view-before'), a = $('#view-after');
    b.disabled = !state.before || !!(rush && rush.active);
    b.textContent = state.isSample ? 'As driven (sim.)' : 'As driven';
    const before = state.view === 'before' && state.before;
    b.setAttribute('aria-pressed', String(!!before)); a.setAttribute('aria-pressed', String(!before));
  }
  const TABS = [['overview', 'Overview'], ['routes', 'Routes'], ['live', 'Live'], ['badges', 'Badges'], ['setup', 'Setup']];
  function renderTabs() {
    const unseen = Object.keys(game.badges).length > (game.seen || 0);
    $('#tabs').innerHTML = TABS.map(([id, lbl]) => '<button type="button" role="tab" id="tab-' + id + '" data-act="tab" data-tab="' + id + '" aria-selected="' + (state.tab === id) + '">' +
      IC[id] + lbl + (id === 'badges' && unseen ? '<span class="dot" aria-label="new"></span>' : '') + '</button>').join('');
  }
  function renderPane() {
    $('#pane').setAttribute('aria-labelledby', 'tab-' + state.tab);
    const f = { overview: paneOverview, routes: paneRoutes, live: paneLive, badges: paneBadges, setup: paneSetup }[state.tab];
    const top = $('#pane').scrollTop;
    $('#pane').innerHTML = f();
    $('#pane').scrollTop = top;
    setRunning(state.running);
  }

  // ------------------------------------------------------- overview
  function paneOverview() {
    const m = state.model, S = m.settings, A = K.planSummary(m, state.after), B = state.before && K.planSummary(m, state.before);
    let hero;
    if (B) {
      const day = B.opCost - A.opCost, pct = B.opCost ? day / B.opCost * 100 : 0;
      hero = '<div class="eyebrow">Kestrel vs ' + (state.isSample ? 'simulated manual dispatch' : 'how your drivers ran it') + '</div>' +
        '<div class="big">' + nt(day * S.workDaysPerMonth) + '</div>' +
        '<div class="sub">' + (day >= 0 ? 'saved' : 'extra cost') + ' per month · ' + Math.abs(pct).toFixed(0) + '% ' + (day >= 0 ? 'cheaper' : 'dearer') + ' per day · ' +
        Math.max(0, B.vehiclesUsed - A.vehiclesUsed) + ' vehicles stay parked</div>';
    } else {
      hero = '<div class="eyebrow">Kestrel plan</div><div class="big">' + nt(A.opCost) + '</div><div class="sub">per day for ' + A.stops + ' stops. Add driver + seq columns to your CSV to compare with what really happened.</div>';
    }
    hero += '<div class="row"><button type="button" class="btn gold" data-act="run">' + IC.spark + ' Re-optimize</button>' +
      '<button type="button" class="btn" data-act="play">' + IC.play.replace('<svg', '<svg width="14" height="14"') + ' Watch the day</button></div>' +
      '<div class="small muted">' + esc(state.running ? 'Searching for a cheaper plan…' : state.status || '') + (state.isSample ? ' · sample data, illustrative only' : '') + '</div>' +
      (HOSTED ? '<div class="small muted" id="roads-status">' + esc(roadsText()) + '</div>' : '');
    const tiles = [
      ['Cost / day', A.opCost, B && B.opCost, nt],
      ['Road km', A.km, B && B.km, km1],
      ['Driver hours', A.workMin / 60, B && B.workMin / 60, (x) => x.toFixed(1)],
      ['Late stops', A.lateCount, B && B.lateCount, int, true],
      ['Vehicles out', A.vehiclesUsed, B && B.vehiclesUsed, (x) => x + ' / ' + m.vehicles.length, true],
      ['CO₂ kg', A.co2, B && B.co2, int],
    ];
    const kp = tiles.map(([k, a, b, f, abs]) => {
      let chip = '';
      if (b != null) {
        if (Math.abs(a - b) < 1e-9) chip = '<span class="chip neutral">same</span>';
        else {
          const better = a < b, txt = abs || !b ? (a > b ? '+' : '−') + int(Math.abs(a - b)) : (a > b ? '+' : '−') + Math.abs((a - b) / b * 100).toFixed(0) + '%';
          chip = '<span class="chip ' + (better ? 'good' : 'bad') + '">' + (better ? IC.down : IC.up) + txt + '</span>';
        }
      }
      const mx = Math.max(a, b || 0) || 1;
      return '<div class="kpi"><div class="k">' + k + '</div><div class="v">' + f(a) + '</div><div class="w">' + (b != null ? 'was ' + f(b) + ' ' : '') + chip + '</div>' +
        (b != null ? '<div class="cmp" aria-hidden="true"><i class="b" style="width:' + (b / mx * 100).toFixed(1) + '%"></i><i class="a" style="width:' + (a / mx * 100).toFixed(1) + '%"></i></div>' : '') + '</div>';
    }).join('');
    let bars = '';
    if (B) {
      const rows = [['Fuel and wear', B.kmCost - A.kmCost], ['Vehicle day costs', B.fixedCost - A.fixedCost], ['Driver pay and overtime', B.laborCost - A.laborCost]];
      const tot = B.opCost - A.opCost, mx = Math.max(1, ...rows.map((r) => Math.abs(r[1])), Math.abs(tot));
      const bar = (l, x, b) => '<div class="bar"><span' + (b ? ' style="font-weight:800"' : '') + '>' + l + '</span><span class="val" style="color:' + (x >= 0 ? 'var(--good)' : 'var(--bad)') + '">' +
        (Math.abs(x) < 0.5 ? 'same' : (x > 0 ? 'saves ' : 'costs ') + nt(Math.abs(x))) + '</span><span class="track"><span class="fill" style="display:block;width:' + (Math.abs(x) / mx * 100).toFixed(1) + '%;background:' +
        (x >= 0 ? 'linear-gradient(90deg,#ff9f1c,#ffc247)' : 'var(--bad)') + '"></span></span></div>';
      bars = '<div class="card"><div class="between"><div class="h2">Where the saving comes from</div><span class="small muted">per day</span></div><div class="bars">' +
        rows.map((r) => bar(r[0], r[1])).join('') + bar('Total', tot, true) + '</div>' +
        (S.payMode === 'salaried' ? '<p class="small muted">Drivers are on full-shift pay, so finishing early saves no wages. Switch to hourly pay in Setup if they are contractors.</p>' : '') + '</div>';
    }
    const how = '<details class="how card"><summary>How it works, and what it can\'t do yet</summary><ul>' +
      '<li><b>Planning.</b> Regret insertion builds a first plan, then a large-neighbourhood search pulls stops out and puts them back a few thousand times, keeping every change that cuts cost.</li>' +
      '<li><b>One plan, mixed fleet.</b> Scooters, vans and trucks share the work. Bulky items only go on vehicles that can take them. Pickups ride with deliveries, and vehicles reload at the depot when full.</li>' +
      '<li><b>The 3D map.</b> Hex height shows parcel weight per 0.55 km cell. Routes are drawn as arcs between stops. They are not streets, and distances are straight-line × 1.3.</li>' +
      '<li><b>The sample is simulated.</b> The "as driven" plan imitates a dispatcher with fixed district territories. Real savings need your real routes.</li>' +
      '<li><b>Costs are your assumptions.</b> Overtime uses Labor Standards Act minimums (1.34× first 2 h, 1.67× after, 12 h cap). Check with payroll.</li>' +
      '<li><b>Private.</b> Everything runs on this device. XP and badges are stored only in this browser.</li></ul></details>';
    return '<div class="hero">' + hero + '</div><div class="kgrid">' + kp + '</div>' + bars + how;
  }

  // --------------------------------------------------------- routes
  function chipsFor(res, m, v) {
    if (!res.used) return '<span class="chip neutral">Parked today</span>';
    const c = [];
    c.push(res.lateCount ? '<span class="chip bad">' + IC.late + res.lateCount + ' late</span>' : '<span class="chip good">' + IC.ok + 'On time</span>');
    if (res.overtimeMin > 0.5) c.push('<span class="chip warn">' + IC.ot + Math.round(res.overtimeMin) + ' min OT</span>');
    if (res.trips > 1) c.push('<span class="chip neutral">' + res.trips + ' trips</span>');
    return c.join('');
  }
  function paneRoutes() {
    const D = state.details, m = D.m, sol = D.sol;
    const title = D.sol === state.before ? (state.isSample ? 'As driven (simulated)' : 'As driven') : rush && rush.active ? 'Call-in Rush plan' : 'Kestrel plan';
    let html = '<div class="between"><div class="h2">' + title + '</div><span class="small muted">Tap a vehicle for its run sheet</span></div><div class="vlist">';
    sol.routes.forEach((r, v) => {
      const veh = m.vehicles[v], res = D.det[v], open = state.sel === v, kind = KIND[veh.kind] || [veh.kind, ''];
      html += '<div class="vcard" style="--c:' + colorOf(v) + '" data-open="' + open + '"><button type="button" class="vhead" data-act="sel" data-v="' + v + '" aria-expanded="' + open + '">' +
        '<span class="vicon">' + (IC[veh.kind] || IC.van) + '</span><span><span class="vname">' + esc(veh.name) + '</span>' +
        '<span class="vmeta"><span>' + esc(kind[0]) + ' ' + esc(kind[1]) + '</span>' + (res.used ? '<span>' + res.stopCount + ' stops</span><span>' + km1(res.km) + ' km</span><span>' + T(res.departDepot) + '–' + T(res.endT) + '</span>' : '') + '</span>' +
        '<span class="vchips">' + chipsFor(res, m, v) + '</span>' +
        (res.used ? '<span class="load" title="Peak load"><i style="width:' + Math.min(100, res.peak / veh.capKg * 100).toFixed(0) + '%"></i></span>' : '') + '</span>' +
        '<span class="vcost">' + (res.used ? nt(res.opCost) : nt(K.idleCost(m, v))) + '</span></button>';
      if (open && res.used) html += runSheet(v);
      html += '</div>';
    });
    html += '</div>';
    if (sol.unassigned.length) html += '<div class="msg err">' + sol.unassigned.length + ' stops could not be placed (' + sol.unassigned.slice(0, 6).map((k) => esc(state.problem.stops[k - 1] ? state.problem.stops[k - 1].id : k)).join(', ') +
      '). Usually a bulky item with no van in the fleet, or a parcel heavier than every vehicle.</div>';
    return html;
  }
  function runSheet(v) {
    const D = state.details, m = D.m, det = D.det[v], stops = D.m.problem.stops;
    let n = 0;
    let li = '<li><span class="t">' + T(det.departDepot) + '</span><span class="pin r"></span><span>Leave ' + esc(state.problem.depot.name || 'depot') + '</span><span></span></li>';
    for (const e of det.schedule) {
      if (e.node === 0) { li += '<li><span class="t">' + T(e.arr) + '</span><span class="pin r"></span><span class="muted">Reload at depot, leave ' + T(e.end) + '</span><span></span></li>'; continue; }
      const s = stops[e.node - 1], late = e.start > m.twE[e.node] + 1e-9;
      li += '<li class="' + (late ? 'late' : '') + '"><span class="t">' + T(e.start) + '</span><span class="pin' + (s.type === 'P' ? ' p' : '') + '"></span><span>' + (++n) + '. ' + esc(s.name) +
        ' <span class="muted small">' + esc(s.id) + ' · ' + T(s.twStart) + '–' + T(s.twEnd) + '</span></span><span class="kg">' + (s.type === 'P' ? '+' : '−') + int(s.kg) + ' kg</span></li>';
    }
    li += '<li><span class="t">' + T(det.endT) + '</span><span class="pin r"></span><span>Back at depot · ' + km1(det.km) + ' km</span><span></span></li>';
    const links = K.mapsLinks(m, D.sol.routes[v]).map((u, i, a) => '<a class="btn small" href="' + esc(u) + '" target="_blank" rel="noopener">Maps' + (a.length > 1 ? ' ' + (i + 1) : '') + '</a>').join('');
    return '<div class="sheetlist"><div class="row"><button type="button" class="btn small" data-act="follow" data-v="' + v + '">' + IC.target + ' Show on map</button>' +
      '<button type="button" class="btn small" data-act="copy-sheet" data-v="' + v + '">' + IC.copy + ' Copy for LINE</button>' + links + '</div>' +
      '<div class="copybox" id="copy-fallback-' + v + '" hidden></div><ul class="steps" style="--c:' + colorOf(v) + '">' + li + '</ul>' +
      '<p class="small muted">Fuel and wear ' + nt(det.kmCost) + ' · driver ' + nt(det.laborCost) + ' · day cost ' + nt(det.fixedCost) + ' · peak load ' + int(det.peak) + ' / ' + int(m.vehicles[v].capKg) + ' kg</p></div>';
  }
  function runSheetText(v) {
    const D = state.details, det = D.det[v], veh = D.m.vehicles[v], stops = D.m.problem.stops;
    const lines = ['Kestrel run sheet · ' + veh.name, T(det.departDepot) + ' leave ' + (state.problem.depot.name || 'depot')];
    let n = 0;
    for (const e of det.schedule) {
      if (e.node === 0) { lines.push(T(e.arr) + ' back to depot, reload'); continue; }
      const s = stops[e.node - 1];
      lines.push(T(e.start) + ' ' + (++n) + '. ' + s.name + ' (' + s.id + ') ' + (s.type === 'P' ? 'pick up ' : 'drop ') + s.kg + ' kg, window ' + T(s.twStart) + '-' + T(s.twEnd));
    }
    lines.push(T(det.endT) + ' back at depot · ' + km1(det.km) + ' km');
    return lines.join('\n');
  }

  // ------------------------------------------------------------ live
  function nearestRule(m, sol, node, t) {
    const cands = [];
    sol.routes.forEach((r, v) => {
      const veh = m.vehicles[v];
      if ((m.bulky[node] && !veh.bulkyOk) || m.kg[node] > veh.capKg || t >= veh.shiftEnd) return;
      const pos = K.positionAt(m, v, r, t);
      const out = r.length > 0 && pos.state !== 'off' && pos.state !== 'done' ? 1 : 0;
      cands.push({ v, out, dkm: K.haversineKm(pos.lat, pos.lng, m.lat[node], m.lng[node]) });
    });
    cands.sort((a, b) => (b.out - a.out) || (a.dkm - b.dkm));
    const before = K.planTotal(m, sol);
    for (const c of cands) {
      for (const reload of [false, true]) {
        const trial = K.cloneSol(sol), r = trial.routes[c.v], pos = trial.locked[c.v];
        if (reload) { if (pos === 0 || r[pos - 1] === 0) continue; r.splice(pos, 0, 0, node); } else r.splice(pos, 0, node);
        const res = K.evalRoute(m, c.v, r);
        if (!res.feasible) continue;
        trial.rc[c.v] = res; trial.total = K.planTotal(m, trial);
        const e = K.routeDetail(m, c.v, r).schedule.find((x) => x.node === node);
        const prev = sol.rc[c.v];
        return { v: c.v, sol: trial, planDelta: trial.total - before, opDelta: res.opCost - (prev.used ? prev.opCost : K.idleCost(m, c.v)), eta: e.start, late: Math.max(0, e.start - m.twE[node]), dkm: c.dkm };
      }
    }
    return null;
  }
  /** Why an option costs what it costs: knock-on lateness, overtime, shift balance. */
  function explain(m, locked, o) {
    const before = locked.rc[o.v], after = o.sol.rc[o.v];
    const lateNew = Math.max(0, after.lateCount - before.lateCount) - (o.late > 0.5 ? 1 : 0);
    const ot = Math.max(0, after.overtimeMin - before.overtimeMin);
    const routeDelta = after.cost - (before.used ? before.cost : K.idleCost(m, o.v));
    const balance = o.planDelta - routeDelta;
    const out = [];
    if (o.late > 0.5) out.push('<span class="chip bad">' + IC.late + Math.round(o.late) + ' min late</span>');
    if (lateNew > 0) out.push('<span class="chip bad">' + IC.late + 'makes ' + lateNew + ' other stop' + (lateNew > 1 ? 's' : '') + ' late</span>');
    if (ot > 0.5) out.push('<span class="chip warn">' + IC.ot + '+' + Math.round(ot) + ' min overtime</span>');
    if (o.newVehicle) out.push('<span class="chip warn">sends out a parked vehicle</span>');
    if (balance > 15) out.push('<span class="chip neutral">unbalances shifts</span>');
    return out.join(' ');
  }
  function previewFor(m, o, node, color, width) {
    const r = o.sol.routes[o.v], i = r.indexOf(node);
    const a = i > 0 ? r[i - 1] : 0, b = i < r.length - 1 ? r[i + 1] : 0;
    return { color, width, points: [{ lat: m.lat[a], lng: m.lng[a], node: a }, { lat: m.lat[node], lng: m.lng[node] }, { lat: m.lat[b], lng: m.lng[b], node: b }] };
  }

  function paneLive() {
    if (rush && rush.active) return paneRush();
    const L = state.live;
    const best = game.rushBest ? '<span class="small muted">Best ' + int(game.rushBest) + ' pts</span>' : '<span class="chip gold">New</span>';
    let html = fleetCard() + '<div class="game"><div class="between"><div class="eyebrow" style="color:var(--sky)">Mini-game</div>' + best + '</div>' +
      '<div class="title">Call-in Rush</div><p class="small muted">5 customers phone in pickups across the afternoon. You pick the vehicle, Kestrel scores you against the best choice and against the usual "send the nearest driver" rule. Fast, cheap picks build a streak.</p>' +
      '<button type="button" class="btn gold wide" data-act="rush-start">' + IC.live.replace('<svg', '<svg width="16" height="16"') + ' Play Call-in Rush</button></div>';
    html += '<div class="card"><div class="between"><div class="h2">Live dispatch</div><span class="mono">' + (state.time == null ? '13:00' : T(state.time)) + '</span></div>' +
      '<p class="small muted">Set the clock with the timeline, then drop a pickup. Kestrel ranks every vehicle by what the detour really costs. Stops already done, and parcels already on board, stay where they are.</p>' +
      '<div class="row"><button type="button" class="btn ' + (L.adding ? 'gold' : '') + '" data-act="live-add" aria-pressed="' + L.adding + '">' + (L.adding ? 'Tap the map…' : 'Drop a pickup') + '</button>' +
      '<button type="button" class="btn" data-act="live-random">Random call-in</button><button type="button" class="btn" data-act="live-replan">Re-plan from ' + T(state.time == null ? 780 : state.time) + '</button></div>' +
      requestHTML() + '</div>';
    html += '<div class="card"><div class="h2" style="font-size:15px">Today\'s changes</div>' + (L.log.length ? '<ol class="log">' + L.log.map((x) => '<li><span class="t">' + T(x.t) + '</span> ' + x.html + '</li>').join('') + '</ol>' : '<p class="small muted">Assigned call-ins and re-plans show up here.</p>') + '</div>';
    return html;
  }
  function requestHTML() {
    const L = state.live, pq = L.pending;
    if (!pq) return '';
    const O = L.opts, m = O && O.m;
    let html = '<div class="req"><div class="between"><b>Call-in ' + esc(pq.id) + ' · ' + T(pq.release) + '</b><button type="button" class="btn small" data-act="live-cancel">Discard</button></div>' +
      '<div class="fields"><label class="field" for="req-kg">Weight kg<input type="number" id="req-kg" min="1" max="2000" step="1" value="' + pq.kg + '"></label>' +
      '<label class="field" for="req-win">Within<select id="req-win">' + [60, 90, 120, 180, 240].map((w) => '<option value="' + w + '"' + (pq.twEnd - pq.twStart === w ? ' selected' : '') + '>' + (w / 60) + ' h</option>').join('') + '</select></label>' +
      '<label class="check" for="req-bulky"><input type="checkbox" id="req-bulky"' + (pq.bulky ? ' checked' : '') + '> Bulky</label></div>';
    if (!O || !O.opts.length) return html + '<div class="msg err">No vehicle can take this one: too heavy or bulky for everything still on shift.</div></div>';
    html += '<ul class="opts">' + O.opts.map((o, i) => '<li class="opt' + (i === 0 ? ' best' : '') + '" style="--c:' + colorOf(o.v) + '"><i></i><span><b>' + esc(m.vehicles[o.v].name) + '</b>' +
      (i === 0 ? ' <span class="chip gold">Kestrel pick</span>' : '') + '</span><button type="button" class="btn small go' + (i === 0 ? ' gold' : '') + '" data-act="live-assign" data-i="' + i + '">Assign</button>' +
      '<span class="sub"><span>there ' + T(o.eta) + '</span><span>+' + km1(Math.max(0, o.kmDelta)) + ' km</span><span>' + sgn(o.opDelta) + '</span>' + (o.reload ? '<span class="chip neutral">via depot to unload</span>' : '') + explain(m, O.locked, o) + '</span></li>').join('') + '</ul>';
    if (O.nearA) {
      const b = O.opts[0], diff = O.nearA.planDelta - b.planDelta;
      html += '<p class="rule">Nearest driver goes now: <b>' + esc(m.vehicles[O.nearA.v].name) + '</b>, there ' + T(O.nearA.eta) + ', ' + sgn(O.nearA.opDelta) +
        (O.nearA.late > 0.5 ? ', ' + Math.round(O.nearA.late) + ' min late' : '') + '. ' +
        (O.nearA.v === b.v ? 'Same vehicle as Kestrel this time.' : diff > 0.5 ? 'Kestrel\'s pick avoids ' + nt(diff) + ' in extra cost, lateness and imbalance.' : '') + '</p>';
    }
    return html + '</div>';
  }
  function newRequest(lat, lng) {
    const L = state.live;
    if (state.time == null) setTime(13 * 60);
    L.counter++;
    const t = state.time;
    L.pending = { id: 'C' + String(L.counter).padStart(2, '0'), name: 'Call-in pickup ' + L.counter, lat: +lat.toFixed(5), lng: +lng.toFixed(5),
      kg: 8 + Math.round(Math.random() * 12), type: 'P', bulky: false, twStart: t, twEnd: t + 120, service: 5, release: t, live: true };
    L.adding = false; hideHint();
    computeOptions();
  }
  async function computeOptions() {
    const L = state.live, pending = L.pending, p = state.problem;
    const p2 = Object.assign({}, p, { stops: p.stops.concat([pending]) });
    const D = await extendKm(p2, roadKm(p));
    if (L.pending !== pending || state.problem !== p) return;
    const m = K.buildModel(p2, D);
    const node = m.N - 1, t = state.time;
    const locked = K.lockAt(m, K.attach(m, state.after), t);
    const opts = K.insertionOptions(m, locked, node).slice(0, 3);
    const nearA = nearestRule(m, locked, node, t);
    const nearB = state.before ? nearestRule(m, K.lockAt(m, K.attach(m, state.before), t), node, t) : null;
    L.opts = { m, node, opts, nearA, nearB, locked, D };
    scene.setBeacon({ lat: L.pending.lat, lng: L.pending.lng, label: L.pending.id + ' · ' + L.pending.kg + ' kg' });
    const pv = [];
    if (nearA && opts[0] && nearA.v !== opts[0].v) pv.push(previewFor(m, nearA, node, '#ffffff', 0.022));
    if (opts[0]) pv.push(previewFor(m, opts[0], node, '#ffc247', 0.04));
    scene.setPreview(pv);
    if (state.tab === 'live') renderPane();
    openSheet('half');
  }
  function clearRequest() {
    state.live.pending = null; state.live.opts = null;
    scene.setBeacon(null); scene.setPreview(null);
  }
  function assign(i) {
    const L = state.live, O = L.opts;
    if (!O || !O.opts[i]) return;
    const o = O.opts[i];
    state.problem = O.m.problem;
    if (O.D) { roads.D = O.D; roads.N = state.problem.stops.length + 1; roads.sig = sigOf(state.problem); }
    state.model = O.m;
    state.after = o.sol;
    if (state.before) {
      if (O.nearB) state.before = O.nearB.sol;
      else { state.before = K.attach(O.m, state.before); state.before.unassigned.push(O.node); state.before.total = K.planTotal(O.m, state.before); }
      state.baseSeqs = seqsFromSol(state.problem, state.before);
    }
    const near = O.nearA;
    L.log.unshift({ t: state.time, html: '<b>' + esc(L.pending.id) + '</b> → ' + esc(O.m.vehicles[o.v].name) + ', there ' + T(o.eta) + ', ' + sgn(o.opDelta) +
      (near && near.v !== o.v ? ' <span class="muted">(nearest driver: ' + esc(O.m.vehicles[near.v].name) + ', ' + sgn(near.opDelta) + ')</span>' : '') });
    clearRequest();
    game.callins = (game.callins || 0) + 1; saveGame();
    addXP(i === 0 ? 25 : 10, i === 0 ? 'Smart dispatch' : 'Call-in assigned');
    if (game.callins >= 3) unlock('callin-3');
    renderResults(false);
  }
  async function replan() {
    const m = state.model, t = state.time == null ? 13 * 60 : state.time;
    if (state.time == null) setTime(t);
    stopPlay();
    const prev = K.planSummary(m, state.after).opCost;
    const best = await optimize({ from: K.lockAt(m, K.attach(m, state.after), t), budgetMs: 1700, iterations: 1600 });
    if (!best) return;
    const now = K.planSummary(state.model, best).opCost;
    state.live.log.unshift({ t, html: 'Re-planned unfinished stops: ' + nt(prev) + ' → ' + nt(now) + (now < prev - 0.5 ? ' <span class="chip good">' + IC.down + nt(prev - now) + '</span>' : ' (already the best found)') });
    if (now < prev - 0.5) addXP(Math.min(80, 10 + Math.round((prev - now) / 10)), 'Live re-plan');
    if (state.tab === 'live') renderPane();
  }

  // ------------------------------------------------------------ rush
  const RUSH_ROUNDS = 5, RUSH_SECS = 20;
  function startRush() {
    stopPlay(); clearRequest(); hidePop();
    state.view = 'after';
    const p = Object.assign({}, state.problem, { stops: state.problem.stops.slice() });
    rush = { active: true, round: 0, score: 0, streak: 0, bestStreak: 0, perfect: 0, saved: 0, results: [], p, m: state.model, D: roadKm(state.problem),
      sol: clearLocks(K.attach(state.model, state.after)), t: 12 * 60 + 25, cur: null, timer: null, done: false };
    game.rushPlays = (game.rushPlays || 0) + 1; saveGame();
    renderPlanSwitch();
    nextRound();
  }
  async function nextRound() {
    const R = rush;
    rush.round++;
    rush.t = Math.min(16 * 60 + 30, rush.t + 25 + Math.round(Math.random() * 4) * 5);
    const m0 = rush.m, k = 1 + Math.floor(Math.random() * (m0.N - 1));
    const bulky = Math.random() < 0.18;
    const req = { id: 'R' + rush.round, name: 'Rush call-in ' + rush.round, lat: +(m0.lat[k] + (Math.random() - 0.5) * 0.014).toFixed(5), lng: +(m0.lng[k] + (Math.random() - 0.5) * 0.014).toFixed(5),
      kg: bulky ? 80 + Math.round(Math.random() * 60) : 4 + Math.round(Math.random() * 22), type: 'P', bulky, twStart: rush.t, twEnd: rush.t + 120, service: 5, release: rush.t, live: true };
    rush.p.stops.push(req);
    const D = await extendKm(rush.p, rush.D);
    if (rush !== R || !rush.active) return;
    const m = K.buildModel(rush.p, D);
    rush.m = m;
    const node = m.N - 1;
    const locked = K.lockAt(m, K.attach(m, rush.sol), rush.t);
    rush.sol = locked;
    const opts = K.insertionOptions(m, locked, node);
    const byV = new Map(opts.map((o) => [o.v, o]));
    rush.cur = { req, node, locked, opts, byV, best: opts[0] || null, near: nearestRule(m, locked, node, rush.t), deadline: performance.now() + RUSH_SECS * 1000, picked: null };
    if (!rush.cur.best) {
      rush.p.stops.pop(); rush.m = K.buildModel(rush.p, rush.D); rush.round--;
      rush.retries = (rush.retries || 0) + 1;
      if (rush.retries > 8) { rush.round = RUSH_ROUNDS; finishRush(); return; }
      return nextRound();
    }
    rush.D = D;
    setTime(rush.t);
    scene.setBeacon({ lat: req.lat, lng: req.lng, label: req.id + ' · ' + req.kg + ' kg' + (bulky ? ' · bulky' : '') });
    scene.setPreview(null);
    pushPlan(false);
    scene.flyTo(req.lat, req.lng, 16);
    state.tab = 'live'; renderTabs(); renderPane(); openSheet('half');
    clearInterval(rush.timer);
    rush.timer = setInterval(tickRush, 100);
  }
  function tickRush() {
    if (!rush || !rush.cur || rush.cur.picked) return;
    const left = Math.max(0, (rush.cur.deadline - performance.now()) / 1000);
    const ring = $('#rush-ring'); if (ring) ring.setAttribute('stroke-dasharray', (left / RUSH_SECS * 125.7).toFixed(1) + ' 125.7');
    const tx = $('#rush-secs'); if (tx) tx.textContent = Math.ceil(left);
    if (left <= 0) { const n = rush.cur.near || rush.cur.best; rushPick(n.v, true); }
  }
  function rushPick(v, timeout) {
    const c = rush && rush.cur; if (!c || c.picked) return;
    const o = c.byV.get(v) || (timeout ? c.best : null); if (!o) return;
    v = o.v;
    clearInterval(rush.timer);
    const secs = Math.max(0, (c.deadline - performance.now()) / 1000);
    const gap = o.planDelta - c.best.planDelta;
    const nearGap = c.near ? Math.max(0, c.near.planDelta - c.best.planDelta) : 200;
    const perfect = !timeout && (v === c.best.v || gap < 1);
    const pts = timeout ? 0 : perfect ? 100 : Math.max(0, Math.round(100 * (1 - gap / Math.max(60, nearGap + 60))));
    rush.streak = perfect ? rush.streak + 1 : 0;
    rush.bestStreak = Math.max(rush.bestStreak, rush.streak);
    const mult = perfect ? 1 + 0.25 * Math.min(4, rush.streak - 1) : 1;
    const bonus = timeout ? 0 : Math.round(secs * 2.5);
    const roundScore = Math.round((pts + bonus) * mult);
    const vsRule = c.near ? c.near.planDelta - o.planDelta : 0;
    rush.score += roundScore; rush.saved += vsRule; if (perfect) rush.perfect++;
    c.picked = { v, o, perfect, roundScore, pts, bonus, mult, gap, vsRule, timeout };
    rush.results.push(c.picked);
    rush.sol = o.sol;
    pushPlan(false);
    const pv = [previewFor(rush.m, o, c.node, '#ffffff', 0.03)];
    if (c.best.v !== v) pv.push(previewFor(rush.m, c.best, c.node, '#ffc247', 0.04));
    scene.setPreview(pv);
    if (perfect) { confetti(null, null, 60); unlock('perfect'); }
    if (rush.streak >= 3) unlock('hat-trick');
    renderPane();
  }
  function finishRush() {
    rush.done = true;
    const stars = rush.score >= 520 ? 3 : rush.score >= 340 ? 2 : 1;
    rush.stars = stars;
    const isBest = rush.score > (game.rushBest || 0);
    game.rushBest = Math.max(game.rushBest || 0, rush.score); saveGame();
    scene.setBeacon(null); scene.setPreview(null);
    addXP(Math.round(rush.score / 4), 'Call-in Rush · ' + stars + ' star' + (stars > 1 ? 's' : ''));
    if (stars === 3) unlock('three-star');
    if (rush.saved >= 300) unlock('beat-rule');
    if (isBest) confetti();
    rush.isBest = isBest;
    renderPane();
  }
  function endRush(silent) {
    if (!rush) return;
    clearInterval(rush.timer);
    rush = null;
    if (silent) return;
    scene.setBeacon(null); scene.setPreview(null);
    setTime(null);
    renderPlanSwitch();
    pushPlan(true);
    renderPane();
  }
  function paneRush() {
    const r = rush, c = r.cur, m = r.m;
    const bar = '<div class="rushbar">' + Array.from({ length: RUSH_ROUNDS }, (_, i) => {
      const res = r.results[i];
      return '<i class="' + (res ? (res.perfect ? 'done' : 'miss') : i === r.round - 1 && !r.done ? 'now' : '') + '"></i>';
    }).join('') + '</div>';
    const head = '<div class="between"><div class="eyebrow" style="color:var(--sky)">Call-in Rush · ' + (r.done ? 'final' : 'call ' + r.round + ' of ' + RUSH_ROUNDS) + '</div>' +
      '<button type="button" class="btn small" data-act="rush-quit">Quit</button></div>' + bar +
      '<div class="scoreline"><b>' + int(r.score) + '</b><span>' + (r.streak > 1 ? '<span class="streak">' + IC.flame + r.streak + ' streak</span> ' : '') + '<span class="small muted">points</span></span></div>';
    if (r.done) {
      return '<div class="game">' + head + '<div class="stars" style="justify-content:center">' + [1, 2, 3].map((i) => IC.star(i <= r.stars).replace('<svg', '<svg width="40" height="40"')).join('') + '</div>' +
        '<div class="verdict" style="text-align:center">' + (r.stars === 3 ? 'Harbor-master dispatching' : r.stars === 2 ? 'Sharp dispatching' : 'Keep practising') + (r.isBest ? ' · new best' : '') + '</div>' +
        '<div class="cmpt"><div><span>Perfect picks</span><span>' + r.perfect + ' / ' + RUSH_ROUNDS + '</span></div><div><span>Longest streak</span><span>' + r.bestStreak + '</span></div>' +
        '<div><span>vs "nearest driver goes"</span><span style="color:' + (r.saved >= 0 ? 'var(--good)' : 'var(--bad)') + '">' + (r.saved >= 0 ? 'saved ' : 'cost ') + nt(Math.abs(r.saved)) + '</span></div>' +
        '<div><span>Best score</span><span>' + int(game.rushBest) + '</span></div></div>' +
        '<div class="row"><button type="button" class="btn gold" data-act="rush-start">Play again</button><button type="button" class="btn" data-act="rush-quit">Back to the plan</button></div>' +
        '<p class="small muted">Rush plays on a copy of today\'s plan. Your real plan is unchanged.</p></div>';
    }
    let body = '';
    const req = c.req;
    if (!c.picked) {
      const left = Math.max(0, (c.deadline - performance.now()) / 1000);
      body += '<div class="between"><div><div class="h2">' + esc(req.id) + ' · ' + T(r.t) + '</div><div class="small muted">Pickup ' + req.kg + ' kg' + (req.bulky ? ', bulky' : '') + ', within 2 h. Who goes?</div></div>' +
        '<svg class="timer" viewBox="0 0 46 46" aria-label="Seconds left"><circle cx="23" cy="23" r="20" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="4"/>' +
        '<circle id="rush-ring" cx="23" cy="23" r="20" fill="none" stroke="#ffc247" stroke-width="4" stroke-linecap="round" stroke-dasharray="' + (left / RUSH_SECS * 125.7).toFixed(1) + ' 125.7" transform="rotate(-90 23 23)"/>' +
        '<text id="rush-secs" x="23" y="28" text-anchor="middle" font-family="Unbounded, sans-serif" font-weight="800" font-size="14" fill="#eaf2f8">' + Math.ceil(left) + '</text></svg></div>';
      body += '<div class="picks">' + m.vehicles.map((veh, v) => {
        const o = c.byV.get(v), route = c.locked.routes[v];
        const pos = K.positionAt(m, v, route, r.t);
        const dkm = K.haversineKm(pos.lat, pos.lng, req.lat, req.lng) * m.settings.circuity;
        const left2 = route.filter((x, i) => x && i >= c.locked.locked[v]).length;
        let why = '';
        if (!o) why = req.bulky && !veh.bulkyOk ? 'Can\'t carry bulky' : req.kg > veh.capKg ? 'Too heavy' : r.t >= veh.shiftEnd ? 'Shift over' : 'No room';
        const where = { off: 'not started', loading: 'at depot', waiting: 'waiting', driving: 'driving', 'at stop': 'at a stop', reloading: 'reloading', returning: 'heading back', done: 'back at depot', idle: 'parked' }[pos.state] || pos.state;
        return '<button type="button" class="pick" style="--c:' + colorOf(v) + '" data-act="rush-pick" data-v="' + v + '"' + (o ? '' : ' disabled') + '>' +
          '<span class="pn"><i></i>' + esc(veh.name) + '</span><span class="pm">' + (o ? km1(dkm) + ' km away · ' + where : why) + '</span>' +
          (o ? '<span class="pm">' + left2 + ' stops left</span>' : '') + '</button>';
      }).join('') + '</div><p class="small muted">Tip: the nearest vehicle is not always cheapest. Watch for drivers with tight windows ahead, or a parked van that would have to start up.</p>';
    } else {
      const p = c.picked, best = c.best, near = c.near;
      const name = (v) => esc(m.vehicles[v].name);
      body += '<div class="verdict' + (p.perfect ? ' perfect' : '') + '">' + (p.timeout ? 'Too slow: the nearest driver went' : p.perfect ? 'Perfect pick!' : p.pts >= 60 ? 'Close call' : 'Costly pick') + '</div>' +
        '<div class="cmpt"><div><span>Your pick: ' + name(p.v) + '</span><span>' + sgn(p.o.planDelta) + '</span></div>' +
        '<div><span>Kestrel: ' + name(best.v) + '</span><span style="color:var(--gold)">' + sgn(best.planDelta) + '</span></div>' +
        (near ? '<div><span>Nearest driver: ' + name(near.v) + '</span><span>' + sgn(near.planDelta) + '</span></div>' : '') + '</div>' +
        '<div class="row">' + (p.pts ? '<span class="chip good">+' + p.pts + ' accuracy</span>' : '') + (p.bonus ? '<span class="chip neutral">+' + p.bonus + ' speed</span>' : '') +
        (p.mult > 1 ? '<span class="chip gold">×' + p.mult.toFixed(2) + ' streak</span>' : '') + '<span class="chip neutral">= ' + p.roundScore + '</span></div>' +
        '<p class="small muted">Cost here is the full impact: driving, pay and overtime, plus a penalty for every minute any customer waits past their window. ' +
        (best.v !== p.v ? 'Kestrel\'s choice is drawn in gold, yours in white.' : '') + '</p>' +
        '<button type="button" class="btn gold wide" data-act="rush-next">' + (r.round >= RUSH_ROUNDS ? 'See your score' : 'Next call') + '</button>';
    }
    return '<div class="game">' + head + body + '</div>';
  }

  // ---------------------------------------------------------- badges
  function paneBadges() {
    game.seen = Object.keys(game.badges).length; saveGame();
    setTimeout(renderTabs, 0);
    const L = levelOf(game.xp);
    const got = BADGES.filter((b) => game.badges[b.id]).length;
    return '<div class="card"><div class="lvcard">' + levelRing(L, 84) + '<div><div class="eyebrow">Level ' + L.n + '</div><div class="name">' + esc(L.name) + '</div>' +
      '<div class="xpbig"><i style="width:' + (L.frac * 100).toFixed(0) + '%"></i></div><div class="small muted" style="margin-top:6px">' + int(game.xp) + ' XP' + (L.max ? ' · top rank' : ' · ' + int(L.next) + ' to next level') + '</div></div></div></div>' +
      '<div class="statrow"><div class="stat"><b>' + got + '/' + BADGES.length + '</b><span>Badges</span></div><div class="stat"><b>' + int(game.rushBest || 0) + '</b><span>Rush best</span></div><div class="stat"><b>' + int(game.callins || 0) + '</b><span>Call-ins</span></div></div>' +
      '<div class="medals">' + BADGES.map((b) => '<div class="medal' + (game.badges[b.id] ? '' : ' locked') + '">' + medal(b.icon, !!game.badges[b.id]) + '<b>' + esc(b.name) + '</b><span>' + esc(b.desc) + '</span></div>').join('') + '</div>' +
      '<p class="small muted">XP comes from real wins: cheaper plans, smart live dispatch, and Call-in Rush scores. Progress is stored in this browser only.</p>';
  }

  // ----------------------------------------------------------- setup
  function paneSetup() {
    const list = state.draft ? state.draft.next : state.problem.vehicles;
    const S = state.draft ? Object.assign({}, state.model.settings, state.draft.S) : state.model.settings;
    const rows = list.map((v, i) => '<tr><td><i class="sw" style="--c:' + colorOf(i) + '"></i></td>' +
      '<td><input class="name" id="f-' + i + '-name" value="' + esc(v.name) + '" aria-label="Name"></td>' +
      '<td><select id="f-' + i + '-kind" aria-label="Type">' + Object.keys(KIND).map((k) => '<option value="' + k + '"' + (v.kind === k ? ' selected' : '') + '>' + KIND[k][0] + '</option>').join('') + '</select></td>' +
      '<td><input type="number" id="f-' + i + '-capKg" min="1" step="1" value="' + v.capKg + '" aria-label="Capacity kg"></td>' +
      '<td><input type="checkbox" id="f-' + i + '-bulkyOk"' + (v.bulkyOk ? ' checked' : '') + ' aria-label="Takes bulky"></td>' +
      '<td><input type="number" id="f-' + i + '-costKm" min="0" step="0.1" value="' + v.costKm + '" aria-label="NT$ per km"></td>' +
      '<td><input type="number" id="f-' + i + '-wageHr" min="0" step="1" value="' + v.wageHr + '" aria-label="NT$ per hour"></td>' +
      '<td><input type="number" id="f-' + i + '-fixedCost" min="0" step="10" value="' + v.fixedCost + '" aria-label="Day cost"></td>' +
      '<td><input type="number" id="f-' + i + '-speedKmh" min="5" max="80" step="1" value="' + v.speedKmh + '" aria-label="km/h"></td>' +
      '<td><input type="time" id="f-' + i + '-shiftStart" value="' + T(v.shiftStart) + '" aria-label="Shift start"></td>' +
      '<td><input type="time" id="f-' + i + '-shiftEnd" value="' + T(v.shiftEnd) + '" aria-label="Shift end"></td>' +
      '<td><button type="button" class="btn small" data-act="cost-remove" data-i="' + i + '" aria-label="Remove ' + esc(v.name) + '">×</button></td></tr>').join('');
    const cols = [['id', 'D101'], ['name', 'Sanmin bakery'], ['lat, lng', '22.6480, 120.3180 (required)'], ['kg', '12'], ['type', 'D, P or DEPOT'], ['bulky', '0 or 1'],
      ['tw_start, tw_end', '09:00, 12:00'], ['service_min', '6'], ['driver, seq', 'V1, 3 (optional: what really happened)']];
    return '<details class="sec" open><summary>Fleet &amp; costs</summary><div>' +
      '<div class="tablewrap fleet-table"><table><thead><tr><th></th><th>Vehicle</th><th>Type</th><th>kg</th><th>Bulky</th><th>NT$/km</th><th>NT$/h</th><th>Day</th><th>km/h</th><th>Start</th><th>End</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="row"><button type="button" class="btn small" data-act="cost-add"' + (list.length >= MAX_VEHICLES ? ' disabled' : '') + '>Add vehicle</button><span class="small muted">All figures NT$ and editable. Defaults are guesses.</span></div>' +
      '<div class="settings"><div class="radio" role="radiogroup" aria-label="Driver pay"><span class="small muted">Driver pay</span>' +
      '<label><input type="radio" name="payMode" id="s-pay-salaried" value="salaried"' + (S.payMode === 'salaried' ? ' checked' : '') + '> Full shift (conservative)</label>' +
      '<label><input type="radio" name="payMode" id="s-pay-hourly" value="hourly"' + (S.payMode === 'hourly' ? ' checked' : '') + '> Hours worked (contractors)</label></div>' +
      '<label class="field" for="s-circuity">Road factor<input type="number" id="s-circuity" min="1" max="2.5" step="0.05" value="' + S.circuity + '"></label>' +
      '<label class="field" for="s-latePerMin">Late penalty NT$/min<input type="number" id="s-latePerMin" min="0" step="1" value="' + S.latePerMin + '"></label>' +
      '<label class="field" for="s-reloadMin">Reload minutes<input type="number" id="s-reloadMin" min="0" step="1" value="' + S.reloadMin + '"></label>' +
      '<label class="field" for="s-workDaysPerMonth">Work days / month<input type="number" id="s-workDaysPerMonth" min="1" max="31" step="1" value="' + S.workDaysPerMonth + '"></label>' +
      '<label class="field" for="s-fairnessPerHour">Balance shifts: <span id="s-fair-out">' + (S.fairnessPerHour ? 'NT$ ' + S.fairnessPerHour + '/h' : 'off') + '</span><input type="range" id="s-fairnessPerHour" min="0" max="300" step="10" value="' + S.fairnessPerHour + '"></label></div>' +
      '<div id="cost-msg"></div><div class="row"><button type="button" class="btn gold" data-act="cost-apply">Apply and re-optimize</button>' + (state.draft ? '<button type="button" class="btn" data-act="cost-discard">Discard</button>' : '') + '</div></div></details>' +
      '<details class="sec"' + (state.notices.length ? ' open' : '') + '><summary>Your data</summary><div>' +
      '<p class="small muted">One CSV, one row per stop. Export yesterday\'s orders from your TMS or spreadsheet. With driver + seq columns, Kestrel replays the day both ways. No GPS history needed.</p>' +
      '<div class="tablewrap"><table><tbody>' + cols.map((c) => '<tr><td class="t">' + c[0] + '</td><td class="small muted">' + esc(c[1]) + '</td></tr>').join('') + '</tbody></table></div>' +
      '<div class="row"><label class="btn" for="csv-file">Choose CSV file</label><input type="file" id="csv-file" accept=".csv,text/csv" hidden><span class="small muted">or paste below</span></div>' +
      '<textarea id="csv-text" spellcheck="false" aria-label="CSV text" placeholder="id,name,lat,lng,kg,type,bulky,tw_start,tw_end,service_min,driver,seq"></textarea>' +
      '<div id="csv-msg">' + state.notices.map((n) => '<div class="msg ' + n.cls + '">' + esc(n.text) + '</div>').join('') + '</div>' +
      '<div class="row"><button type="button" class="btn gold" data-act="csv-load">Load CSV</button><button type="button" class="btn" data-act="csv-sample">Back to sample day</button></div>' +
      '<div class="row"><button type="button" class="btn small" data-act="csv-copy-plan">' + IC.copy + ' Copy Kestrel plan as CSV</button><button type="button" class="btn small" data-act="csv-copy-input">' + IC.copy + ' Copy template</button></div>' +
      '<div class="copybox" id="copy-fallback-data" hidden></div></div></details>' +
      '<details class="sec"><summary>Reset game progress</summary><div><p class="small muted">Clears XP, level and badges in this browser.</p><div class="row"><button type="button" class="btn small" data-act="game-reset">Reset progress</button></div></div></details>';
  }
  function readCosts() {
    const vs = state.draft ? state.draft.next : state.problem.vehicles, errs = [];
    const num = (id, lo) => { const e = $('#' + id); const x = parseFloat(e && e.value); if (!isFinite(x) || x < lo) errs.push(id); return x; };
    const next = vs.map((v, i) => {
      const o = Object.assign({}, v);
      o.name = ($('#f-' + i + '-name').value || '').trim() || v.name;
      o.kind = $('#f-' + i + '-kind').value;
      o.capKg = num('f-' + i + '-capKg', 1); o.bulkyOk = $('#f-' + i + '-bulkyOk').checked;
      o.costKm = num('f-' + i + '-costKm', 0); o.wageHr = num('f-' + i + '-wageHr', 0);
      o.fixedCost = num('f-' + i + '-fixedCost', 0); o.speedKmh = num('f-' + i + '-speedKmh', 5);
      o.shiftStart = K.timeToMin($('#f-' + i + '-shiftStart').value); o.shiftEnd = K.timeToMin($('#f-' + i + '-shiftEnd').value);
      if (!isFinite(o.shiftStart) || !isFinite(o.shiftEnd) || o.shiftEnd <= o.shiftStart) errs.push(o.name + ' shift');
      o.co2PerKm = v.co2PerKm != null ? v.co2PerKm : ({ scooter: 0.06, van: 0.24, truck: 0.38 }[o.kind] || 0.24);
      return o;
    });
    const S = Object.assign({}, state.problem.settings, state.draft ? state.draft.S : {});
    S.payMode = $('#s-pay-hourly').checked ? 'hourly' : 'salaried';
    S.circuity = num('s-circuity', 1); S.latePerMin = num('s-latePerMin', 0); S.reloadMin = num('s-reloadMin', 0);
    S.workDaysPerMonth = num('s-workDaysPerMonth', 1); S.fairnessPerHour = num('s-fairnessPerHour', 0);
    return { next, S, errs };
  }
  function applyCosts() {
    const { next, S, errs } = readCosts();
    if (errs.length) { $('#cost-msg').innerHTML = '<div class="msg err">Check: ' + esc(errs.slice(0, 6).join(', ')) + '. Numbers must be positive and shifts must end after they start.</div>'; return; }
    state.problem.vehicles = next; state.problem.settings = S;
    save(); rebuild(); renderAll();
    unlock('tuner');
    optimize();
  }
  function newVehicleId(list) { const ids = new Set(list.map((v) => v.id)); let i = 1; while (ids.has('X' + i)) i++; return 'X' + i; }
  function loadCSV(text) {
    let out;
    try { out = K.stopsFromCSV(text); } catch (e) { $('#csv-msg').innerHTML = '<div class="msg err">' + esc(e.message) + '</div>'; return; }
    const notes = out.warnings.slice(0, 6);
    if (out.warnings.length > 6) notes.push((out.warnings.length - 6) + ' more rows skipped.');
    let depot = out.depot;
    if (!depot) {
      depot = { name: 'Depot (centre of stops)', lat: out.stops.reduce((a, s) => a + s.lat, 0) / out.stops.length, lng: out.stops.reduce((a, s) => a + s.lng, 0) / out.stops.length };
      notes.push('No DEPOT row, so the depot sits at the centre of your stops. Add a row with type DEPOT to fix it.');
    }
    const fleet = state.problem.vehicles.map((v) => Object.assign({}, v)), byKey = new Map();
    fleet.forEach((v) => { byKey.set(String(v.id).toLowerCase(), v); byKey.set(String(v.name).toLowerCase(), v); });
    let seqs = null;
    const drivers = Object.keys(out.seqByDriver);
    if (drivers.length) {
      seqs = {};
      for (const d of drivers) {
        let veh = byKey.get(d.toLowerCase());
        if (!veh) {
          if (fleet.length >= MAX_VEHICLES) { $('#csv-msg').innerHTML = '<div class="msg err">More than ' + MAX_VEHICLES + ' drivers. This version handles up to ' + MAX_VEHICLES + ' vehicles.</div>'; return; }
          veh = { id: d.slice(0, 24), name: d.slice(0, 40), kind: 'van', capKg: 900, bulkyOk: true, costKm: 4.8, wageHr: 280, fixedCost: 850, speedKmh: 21, shiftStart: 480, shiftEnd: 1020, co2PerKm: 0.24 };
          fleet.push(veh); byKey.set(d.toLowerCase(), veh);
          notes.push('Added "' + d + '" as a van with default costs. Edit it under Fleet & costs.');
        }
        seqs[veh.id] = out.seqByDriver[d];
      }
      const covered = new Set([].concat(...Object.values(seqs)));
      if (out.stops.length - covered.size > 0) notes.push((out.stops.length - covered.size) + ' stops have no driver, so the "as driven" numbers leave them out.');
    }
    state.problem = { name: 'Your data', depot, stops: out.stops, vehicles: fleet, settings: state.problem.settings };
    state.baseSeqs = seqs; state.isSample = false; state.view = 'after';
    state.notices = [{ cls: 'ok', text: 'Loaded ' + out.stops.length + ' stops' + (seqs ? ' and ' + drivers.length + ' drivers\' routes' : '') + '.' }].concat(notes.map((n) => ({ cls: 'note', text: n })));
    save(); rebuild(); renderAll();
    unlock('own-data');
    optimize();
  }
  function copyText(text, fallbackId, btn) {
    const done = () => { if (btn) { const o = btn.innerHTML; btn.textContent = 'Copied'; setTimeout(() => { btn.innerHTML = o; }, 1400); } };
    const fallback = () => {
      const box = document.getElementById(fallbackId); if (!box) return;
      box.hidden = false;
      box.innerHTML = '<span class="small muted">Copying is blocked here. Select the text and copy it yourself.</span><textarea readonly></textarea>';
      const ta = box.querySelector('textarea'); ta.value = text; ta.focus(); ta.select();
    };
    try { const p = navigator.clipboard && navigator.clipboard.writeText(text); if (p && p.then) p.then(done, fallback); else fallback(); } catch (e) { fallback(); }
  }

  // --------------------------------------------------------- timeline
  function dayBounds() {
    const vs = state.model.vehicles;
    return [Math.floor(Math.min(...vs.map((v) => v.shiftStart)) / 30) * 30, Math.ceil((Math.max(...vs.map((v) => v.shiftEnd)) + 120) / 30) * 30];
  }
  function renderTimeline() {
    const [lo, hi] = dayBounds(), tl = $('#tl');
    tl.min = lo; tl.max = hi;
    tl.value = state.time == null ? lo : state.time;
    $('#tl-clock').textContent = state.time == null ? 'Full plan' : T(state.time);
    $('#tl-full').hidden = state.time == null;
    $('#playbtn').innerHTML = state.playing ? IC.pause : IC.play;
    $('#playbtn').setAttribute('aria-label', state.playing ? 'Pause' : 'Play the day');
    renderTimelineStat();
  }
  function renderTimelineStat() {
    const D = state.details; if (!D) return;
    let txt;
    if (state.time == null) {
      const used = D.det.filter((d) => d.used).length;
      txt = D.assign.size + ' stops · ' + used + ' vehicles out · drag to scrub';
    } else {
      let done = 0; D.assign.forEach((a) => { if (a.e.end <= state.time) done++; });
      let road = 0; D.sol.routes.forEach((r, v) => { if (r.length) { const s = K.positionAt(D.m, v, r, state.time).state; if (s !== 'off' && s !== 'done' && s !== 'loading') road++; } });
      txt = done + ' of ' + D.assign.size + ' done · ' + road + ' on the road';
    }
    $('#tl-stat').textContent = txt;
  }
  function setTime(t) {
    state.time = t;
    scene.setTime(t);
    renderTimeline();
    if (state.tab === 'live' && !(rush && rush.active)) {
      if (state.live.pending) { clearRequest(); }
      const mono = $('#pane .card .mono'); if (mono) mono.textContent = t == null ? '13:00' : T(t);
      const rp = $('[data-act="live-replan"]'); if (rp) rp.textContent = 'Re-plan from ' + T(t == null ? 780 : t);
      const rq = $('.req'); if (rq) rq.remove();
    }
  }
  function stopPlay() { if (state.playing) { cancelAnimationFrame(state.playing); state.playing = null; renderTimeline(); } }
  function togglePlay() {
    if (rush && rush.active) return;
    if (state.playing) { stopPlay(); return; }
    const [lo, hi] = dayBounds();
    if (state.time == null || state.time >= hi) setTime(lo);
    const rate = (hi - lo) / 24000;          // the whole day in about 24 seconds, whatever the frame rate
    let last = performance.now();
    const step = (now) => {
      if (!state.playing) return;
      const t = Math.min(hi, state.time + Math.min(250, now - last) * rate);
      last = now;
      setTime(t);
      if (t >= hi) {
        stopPlay();
        if (!game.badges.replay) unlock('replay'); else addXP(5, 'Replay watched');
        return;
      }
      state.playing = requestAnimationFrame(step);
    };
    state.playing = requestAnimationFrame(step);
    renderTimeline();
    openSheet('peek');
  }

  // ------------------------------------------------------------ sheet
  function sheetTopFor(stateName) {
    const H = $('#app').clientHeight, peek = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--peek')) || 204;
    if (stateName === 'full') return 60;
    if (stateName === 'half') return 60 + 0.42 * (H - 60);
    return H - peek;
  }
  function openSheet(s) {
    if (isDesktop()) return;
    if (s === 'half' && state.sheet === 'full') return;
    state.sheet = s;
    $('#sheet').dataset.state = s;
    layoutChrome();
  }
  function layoutChrome() {
    const tl = $('#timeline'), H = $('#app').clientHeight;
    if (isDesktop()) {
      tl.style.bottom = ''; tl.style.opacity = ''; tl.style.pointerEvents = ''; $('#pane').style.paddingBottom = '';
      scene.setInsets($('#app').clientWidth - $('#sheet').getBoundingClientRect().left + 8, 96, 70);
      return;
    }
    const top = sheetTopFor(state.sheet);
    if (state.sheet === 'full') { tl.style.opacity = '0'; tl.style.pointerEvents = 'none'; }
    else { tl.style.opacity = ''; tl.style.pointerEvents = ''; tl.style.bottom = (H - top + 10) + 'px'; }
    $('#pane').style.paddingBottom = (Math.max(0, top - 60) + 28) + 'px';
    if (state.sheet !== 'full') scene.setInsets(0, H - top + 84, 112);
  }
  function initSheet() {
    const sh = $('#sheet');
    let d = null;
    const down = (e) => {
      if (isDesktop()) return;
      if (e.target.closest('.pane')) return;
      d = { id: e.pointerId, y0: e.clientY, top0: sheetTopFor(state.sheet), t0: performance.now(), moved: false };
    };
    const move = (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dy = e.clientY - d.y0;
      if (!d.moved && Math.abs(dy) < 8) return;
      if (!d.moved) { d.moved = true; sh.classList.add('dragging'); }
      const top = Math.max(60, Math.min(sheetTopFor('peek'), d.top0 + dy));
      sh.style.transform = 'translateY(' + (top - 60) + 'px)';
      d.last = top; d.vy = dy / Math.max(1, performance.now() - d.t0);
    };
    const up = (e) => {
      if (!d || e.pointerId !== d.id) return;
      if (d.moved) {
        sh.classList.remove('dragging'); sh.style.transform = '';
        const cands = ['peek', 'half', 'full'].map((s) => [s, sheetTopFor(s)]);
        const proj = d.last + d.vy * 180;
        cands.sort((a, b) => Math.abs(a[1] - proj) - Math.abs(b[1] - proj));
        state.sheet = cands[0][0]; sh.dataset.state = state.sheet; layoutChrome();
        state.ignoreClick = true; setTimeout(() => { state.ignoreClick = false; }, 60);
      }
      d = null;
    };
    sh.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    $('#grab').addEventListener('click', () => { if (!state.ignoreClick) openSheet(state.sheet === 'peek' ? 'half' : state.sheet === 'half' ? 'full' : 'peek'); });
  }

  // -------------------------------------------------------- popover
  function showPop(k, cx, cy) {
    const D = state.details, m = D.m, s = m.problem.stops[k - 1], a = D.assign.get(k);
    if (!s) return;
    const rows = [['Order', esc(s.id)], [s.type === 'P' ? 'Pickup' : 'Delivery', int(s.kg) + ' kg' + (s.bulky ? ' · bulky' : '')], ['Window', T(s.twStart) + '–' + T(s.twEnd)],
      ['Vehicle', a ? esc(m.vehicles[a.v].name) : 'not assigned']];
    if (a) { rows.push(['Arrives', T(a.e.start)]); const late = a.e.start - m.twE[k]; if (late > 0.5) rows.push(['Late by', Math.round(late) + ' min']); }
    const pop = $('#pop');
    pop.innerHTML = '<div class="pt">' + esc(s.name) + '</div>' + rows.map((r) => '<div class="kv"><span>' + r[0] + '</span><span>' + r[1] + '</span></div>').join('');
    pop.hidden = false;
    const app = $('#app').getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    let x = cx - app.left + 14, y = cy - app.top - h - 14;
    if (x + w > app.width - 12) x = cx - app.left - w - 14;
    if (y < 70) y = cy - app.top + 18;
    pop.style.left = Math.max(12, x) + 'px'; pop.style.top = Math.max(12, y) + 'px';
    if (a) selectVehicle(a.v, false);
  }
  function hidePop() { $('#pop').hidden = true; }
  function selectVehicle(v, fly) {
    state.sel = v;
    scene.setSelected(v);
    if (state.tab === 'routes') renderPane();
    if (fly && v >= 0) scene.focusVehicle(v);
  }
  let hintEl = null;
  function showHint(t) { if (!hintEl) { hintEl = document.createElement('div'); hintEl.className = 'hint'; $('#app').appendChild(hintEl); } hintEl.textContent = t; }
  function hideHint() { if (hintEl) { hintEl.remove(); hintEl = null; } }

  // ----------------------------------------------------------- events
  function bind() {
    document.addEventListener('click', (e) => {
      if (state.ignoreClick) return;
      const el = e.target.closest('[data-act]');
      if (!el) { if (!e.target.closest('#pop') && !e.target.closest('canvas')) hidePop(); return; }
      const act = el.dataset.act;
      if (act !== 'sel') hidePop();
      switch (act) {
        case 'tab':
          state.tab = el.dataset.tab;
          if (state.tab !== 'live') { state.live.adding = false; hideHint(); }
          if (state.tab === 'live' && state.time == null && !(rush && rush.active)) setTime(13 * 60);
          renderTabs(); renderPane();
          if (state.sheet === 'peek') openSheet('half');
          break;
        case 'view':
          if (rush && rush.active) return;
          state.view = el.dataset.view; clearRequest(); renderPlanSwitch(); pushPlan(true); renderHUD(); if (state.tab !== 'setup') renderPane();
          break;
        case 'run': optimize({ award: true }); break;
        case 'play': togglePlay(); break;
        case 'tl-full': stopPlay(); if (!(rush && rush.active)) setTime(null); break;
        case 'cam-view': { const to = scene.view === '3d' ? '2d' : '3d'; scene.setView(to); el.textContent = to === '3d' ? '2D' : '3D'; break; }
        case 'cam-fit': scene.fit(); break;
        case 'sel': { const v = +el.dataset.v; selectVehicle(state.sel === v ? -1 : v, false); break; }
        case 'follow': {
          const v = +el.dataset.v;
          selectVehicle(v, false);
          if (state.time == null) { const det = state.details.det[v]; setTime(Math.round((det.departDepot + det.endT) / 2 / 5) * 5); }
          setTimeout(() => scene.focusVehicle(v), 30);
          openSheet('peek');
          break;
        }
        case 'copy-sheet': copyText(runSheetText(+el.dataset.v), 'copy-fallback-' + el.dataset.v, el); break;
        case 'live-add': state.live.adding = !state.live.adding; if (state.live.adding) { showHint('Tap the map where the customer is'); openSheet('peek'); } else hideHint(); renderPane(); break;
        case 'live-random': { const m = state.model, k = 1 + Math.floor(Math.random() * (m.N - 1)); newRequest(m.lat[k] + (Math.random() - 0.5) * 0.012, m.lng[k] + (Math.random() - 0.5) * 0.012); break; }
        case 'live-cancel': clearRequest(); renderPane(); break;
        case 'live-assign': assign(+el.dataset.i); break;
        case 'live-replan': replan(); break;
        case 'rush-start': startRush(); break;
        case 'fleet-start':
          window.KestrelLive.newRoom().then((r) => { fleet.room = r.room; fleet.key = r.key; fleetSave(); fleetConnect(); renderFleet(); });
          break;
        case 'fleet-send': fleetSend(); break;
        case 'fleet-copy': { const veh = state.model.vehicles[+el.dataset.v]; copyText('Kestrel run sheet for ' + veh.name + ': ' + driverLinkFor(veh), 'copy-fallback-fleet-' + el.dataset.v, el); break; }
        case 'fleet-qr': fleet.qr = fleet.qr === +el.dataset.v ? -1 : +el.dataset.v; renderFleet(); break;
        case 'fleet-end':
          if (fleet.link) fleet.link.close();
          Object.assign(fleet, { room: null, key: null, link: null, status: 'off', pos: {}, stat: {}, sentAt: null, qr: -1 });
          fleetSave(); scene.setLive(null); scene.setDone(null); paintFleet(); renderFleet();
          break;
        case 'rush-pick': rushPick(+el.dataset.v, false); break;
        case 'rush-next': if (rush.round >= RUSH_ROUNDS) finishRush(); else nextRound(); break;
        case 'rush-quit': endRush(false); break;
        case 'cost-apply': applyCosts(); break;
        case 'cost-add': {
          const { next, S } = readCosts();
          if (next.length < MAX_VEHICLES) next.push({ id: newVehicleId(next), name: 'Van ' + (next.length + 1), kind: 'van', capKg: 900, bulkyOk: true, costKm: 4.8, wageHr: 280, fixedCost: 850, speedKmh: 21, shiftStart: 480, shiftEnd: 1020, co2PerKm: 0.24 });
          state.draft = { next, S }; renderPane(); $('#cost-msg').innerHTML = '<div class="msg note">Added. Press "Apply and re-optimize" to use it.</div>';
          break;
        }
        case 'cost-remove': {
          const { next, S } = readCosts();
          if (next.length <= 1) { $('#cost-msg').innerHTML = '<div class="msg err">Keep at least one vehicle.</div>'; return; }
          next.splice(+el.dataset.i, 1); state.draft = { next, S }; renderPane();
          $('#cost-msg').innerHTML = '<div class="msg note">Removed. Press "Apply and re-optimize" to re-plan without it.</div>';
          break;
        }
        case 'cost-discard': state.draft = null; renderPane(); break;
        case 'csv-load': { const t = $('#csv-text').value; if (!t.trim()) { $('#csv-msg').innerHTML = '<div class="msg err">Paste CSV text or choose a file first.</div>'; return; } loadCSV(t); break; }
        case 'csv-sample': forget(); state.notices = []; setSample(); state.view = 'after'; rebuild(); renderAll(); optimize(); break;
        case 'csv-copy-plan': copyText(K.stopsToCSV(state.problem, state.after), 'copy-fallback-data', el); break;
        case 'csv-copy-input': copyText(K.stopsToCSV(state.problem, state.before), 'copy-fallback-data', el); break;
        case 'game-reset': Object.assign(game, { xp: 0, badges: {}, rushBest: 0, callins: 0, rushPlays: 0, seen: 0 }); saveGame(); renderHUD(); renderTabs(); renderPane(); break;
        default: break;
      }
    });
    document.addEventListener('input', (e) => {
      const id = e.target.id;
      if (id === 'tl') { stopPlay(); if (!(rush && rush.active)) setTime(+e.target.value); else e.target.value = rush.t; }
      else if (id === 's-fairnessPerHour') { const x = +e.target.value; $('#s-fair-out').textContent = x ? 'NT$ ' + x + '/h' : 'off'; }
    });
    document.addEventListener('change', (e) => {
      const id = e.target.id, L = state.live;
      if ((id === 'req-kg' || id === 'req-win' || id === 'req-bulky') && L.pending) {
        const kg = parseFloat($('#req-kg').value);
        L.pending.kg = isFinite(kg) && kg > 0 ? kg : L.pending.kg;
        L.pending.twEnd = L.pending.twStart + (+$('#req-win').value);
        L.pending.bulky = $('#req-bulky').checked;
        computeOptions();
      } else if (id === 'csv-file') {
        const f = e.target.files && e.target.files[0]; if (!f) return;
        const rd = new FileReader();
        rd.onload = () => { $('#csv-text').value = String(rd.result); loadCSV(String(rd.result)); };
        rd.onerror = () => { $('#csv-msg').innerHTML = '<div class="msg err">Could not read that file. Try pasting its text instead.</div>'; };
        rd.readAsText(f);
      }
    });
    window.addEventListener('resize', () => { layoutChrome(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hidePop(); hideHint(); state.live.adding = false; } });
  }

  // ------------------------------------------------------------- boot
  function start() {
    injectDefs();
    scene = KS.create($('#stage'), {
      onTapStop: (k, x, y) => { if (state.live.adding) return; showPop(k, x, y); },
      onTapVehicle: (v) => { hidePop(); selectVehicle(state.sel === v ? -1 : v, false); },
      onTapGround: (lat, lng) => {
        if (state.live.adding && !(rush && rush.active)) { newRequest(lat, lng); return; }
        hidePop();
        if (state.sel >= 0) selectVehicle(-1, false);
      },
    });
    if (!restore()) setSample();
    try { rebuild(); } catch (e) { forget(); setSample(); rebuild(); }
    bind(); initSheet();
    renderAll();
    layoutChrome();
    optimize({ award: false });
    if (HOSTED) {
      loadRoads();
      fleetLoad(); if (fleet.room) fleetConnect();
      setInterval(() => { if (fleet.room) { paintFleet(); if (state.tab === 'live') renderFleet(); } }, 30000);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
