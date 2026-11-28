/*
 * Kestrel street engine (Web Worker). Loads drivable roads from OpenStreetMap through the Overpass API,
 * builds a directed graph (one-way streets respected), and answers distance-matrix and path requests.
 * Road data © OpenStreetMap contributors, ODbL.
 */
'use strict';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const CLASS = { motorway: 0, trunk: 0, primary: 1, secondary: 2, tertiary: 3, unclassified: 4, residential: 5, living_street: 5 };
let G = null;

function hav(aLat, aLng, bLat, bLng) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(s)));
}

// ------------------------------------------------------------- cache
function idb() {
  return new Promise((res) => {
    try {
      const rq = indexedDB.open('kestrel-roads', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('osm');
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
async function cacheGet(key) {
  const db = await idb(); if (!db) return null;
  return new Promise((res) => { try { const r = db.transaction('osm').objectStore('osm').get(key); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); } catch (e) { res(null); } });
}
async function cachePut(key, val) {
  const db = await idb(); if (!db) return;
  try { db.transaction('osm', 'readwrite').objectStore('osm').put(val, key); } catch (e) { /* quota: ignore */ }
}

async function fetchOverpass(b, urls) {
  const q = '[out:json][timeout:120];(way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street)$"](' +
    [b.s, b.w, b.n, b.e].map((x) => x.toFixed(4)).join(',') + '););out body qt;>;out skel qt;';
  let last = null;
  for (const url of (urls && urls.length ? urls : OVERPASS)) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { last = e; }
  }
  throw new Error('OpenStreetMap street data could not be loaded (' + (last && last.message) + ').');
}

// ------------------------------------------------------------- graph
function build(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const nodeLL = new Map();
  const ways = [];
  for (const el of data.elements || []) {
    if (el.type === 'node') nodeLL.set(el.id, el);
    else if (el.type === 'way' && el.tags && el.tags.highway) ways.push(el);
  }
  const idx = new Map(), lat = [], lng = [];
  const ix = (id) => {
    let i = idx.get(id);
    if (i === undefined) { const n = nodeLL.get(id); if (!n) return -1; i = lat.length; idx.set(id, i); lat.push(n.lat); lng.push(n.lon); }
    return i;
  };
  const ea = [], eb = [], ew = [], segs = [], scls = [];
  for (const w of ways) {
    const hw = String(w.tags.highway).replace(/_link$/, '');
    const cls = CLASS[hw]; if (cls === undefined) continue;
    const ow = String(w.tags.oneway || '').toLowerCase();
    let dir = 0;                                              // 0 both, 1 forward, -1 reverse
    if (ow === 'yes' || ow === 'true' || ow === '1') dir = 1;
    else if (ow === '-1' || ow === 'reverse') dir = -1;
    else if (ow !== 'no' && (w.tags.junction === 'roundabout' || hw === 'motorway')) dir = 1;
    const ns = w.nodes || [];
    for (let k = 0; k + 1 < ns.length; k++) {
      const a = ix(ns[k]), b = ix(ns[k + 1]);
      if (a < 0 || b < 0 || a === b) continue;
      const d = hav(lat[a], lng[a], lat[b], lng[b]);
      if (dir >= 0) { ea.push(a); eb.push(b); ew.push(d); }
      if (dir <= 0) { ea.push(b); eb.push(a); ew.push(d); }
      segs.push(lat[a], lng[a], lat[b], lng[b]); scls.push(cls);
    }
  }
  const n = lat.length, m = ea.length;
  const csr = (from, to) => {
    const off = new Int32Array(n + 1);
    for (let i = 0; i < m; i++) off[from[i] + 1]++;
    for (let i = 0; i < n; i++) off[i + 1] += off[i];
    const pos = off.slice(0, n), t = new Int32Array(m), w = new Float32Array(m);
    for (let i = 0; i < m; i++) { const p = pos[from[i]]++; t[p] = to[i]; w[p] = ew[i]; }
    return { off, to: t, w };
  };
  const fwd = csr(ea, eb), rev = csr(eb, ea);
  const LAT = Float64Array.from(lat), LNG = Float64Array.from(lng);
  // spatial grid for snapping (~200 m cells), only nodes that have edges
  const cell = 0.002, grid = new Map();
  for (let i = 0; i < n; i++) {
    if (fwd.off[i + 1] === fwd.off[i] && rev.off[i + 1] === rev.off[i]) continue;
    const key = Math.floor(LAT[i] / cell) + ':' + Math.floor(LNG[i] / cell);
    let a = grid.get(key); if (!a) grid.set(key, (a = [])); a.push(i);
  }
  G = { n, m, lat: LAT, lng: LNG, fwd, rev, grid, cell, dist: new Float64Array(n), prev: new Int32Array(n), heapN: new Int32Array(m + n + 1), heapD: new Float64Array(m + n + 1) };
  return { nodes: n, edges: m, segs: Float32Array.from(segs), cls: Uint8Array.from(scls) };
}

function snap(la, lo) {
  const ci = Math.floor(la / G.cell), cj = Math.floor(lo / G.cell);
  let best = -1, bd = Infinity;
  for (let r = 0; r <= 10; r++) {
    for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      const a = G.grid.get((ci + di) + ':' + (cj + dj)); if (!a) continue;
      for (const i of a) { const d = hav(la, lo, G.lat[i], G.lng[i]); if (d < bd) { bd = d; best = i; } }
    }
    if (best >= 0 && bd < r * G.cell * 100) break;           // ring radius (km-ish) exceeds best: done
  }
  return { node: best, off: best < 0 ? Infinity : bd };
}

/** Dijkstra from src over graph g ('fwd' or 'rev'); stops when every target is settled. Fills G.dist. */
function dijkstra(src, g, targets) {
  const dist = G.dist, H = G.heapN, HD = G.heapD;
  dist.fill(Infinity);
  let size = 0, left = targets ? targets.size : -1;
  const push = (v, d) => {
    let i = size++;
    while (i > 0) { const p = (i - 1) >> 1; if (HD[p] <= d) break; H[i] = H[p]; HD[i] = HD[p]; i = p; }
    H[i] = v; HD[i] = d;
  };
  const pop = () => {
    const v = H[0], d = HD[0], lv = H[--size], ld = HD[size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1; if (c >= size) break;
      if (c + 1 < size && HD[c + 1] < HD[c]) c++;
      if (HD[c] >= ld) break;
      H[i] = H[c]; HD[i] = HD[c]; i = c;
    }
    H[i] = lv; HD[i] = ld;
    return [v, d];
  };
  dist[src] = 0; push(src, 0);
  const { off, to, w } = g;
  while (size) {
    const [u, d] = pop();
    if (d > dist[u]) continue;
    if (targets && targets.has(u)) { targets.delete(u); if (--left === 0) break; }
    for (let e = off[u]; e < off[u + 1]; e++) {
      const v = to[e], nd = d + w[e];
      if (nd < dist[v]) { dist[v] = nd; push(v, nd); }
    }
  }
}

function astar(s, t) {
  const dist = G.dist, prev = G.prev, H = G.heapN, HD = G.heapD;
  dist.fill(Infinity); prev.fill(-1);
  const tl = G.lat[t], tg = G.lng[t];
  let size = 0;
  const push = (v, f) => { let i = size++; while (i > 0) { const p = (i - 1) >> 1; if (HD[p] <= f) break; H[i] = H[p]; HD[i] = HD[p]; i = p; } H[i] = v; HD[i] = f; };
  const pop = () => { const v = H[0], lv = H[--size], ld = HD[size]; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= size) break; if (c + 1 < size && HD[c + 1] < HD[c]) c++; if (HD[c] >= ld) break; H[i] = H[c]; HD[i] = HD[c]; i = c; } H[i] = lv; HD[i] = ld; return v; };
  dist[s] = 0; push(s, hav(G.lat[s], G.lng[s], tl, tg));
  const { off, to, w } = G.fwd;
  let guard = 0;
  while (size && guard++ < 2e6) {
    const u = pop();
    if (u === t) break;
    for (let e = off[u]; e < off[u + 1]; e++) {
      const v = to[e], nd = dist[u] + w[e];
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; push(v, nd + hav(G.lat[v], G.lng[v], tl, tg)); }
    }
  }
  if (dist[t] === Infinity) return null;
  const out = [];
  for (let v = t; v !== -1; v = prev[v]) { out.push(v); if (v === s) break; }
  return out.reverse();
}

function matrixFor(pts, circuity) {
  const N = pts.length, sn = pts.map((p) => snap(p[0], p[1]));
  const D = new Float64Array(N * N);
  const nodes = sn.map((x) => x.node);
  for (let i = 0; i < N; i++) {
    const targets = new Set(nodes.filter((x) => x >= 0));
    if (sn[i].node >= 0) dijkstra(sn[i].node, G.fwd, targets);
    for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const straight = hav(pts[i][0], pts[i][1], pts[j][0], pts[j][1]);
      let d = sn[i].node >= 0 && sn[j].node >= 0 ? sn[i].off + G.dist[sn[j].node] + sn[j].off : Infinity;
      if (sn[i].node === sn[j].node && sn[i].node >= 0) d = straight;
      if (!isFinite(d) || sn[i].off > 1.5 || sn[j].off > 1.5) d = straight * circuity;  // off the network: fall back
      D[i * N + j] = Math.max(d, straight);
    }
  }
  return { D, snapped: sn.filter((x) => x.off < 1.5).length };
}

/** Add one point to an existing N×N matrix (forward row + reverse column). */
function extend(pts, D0, circuity) {
  const N0 = pts.length - 1, N = pts.length, D = new Float64Array(N * N);
  for (let i = 0; i < N0; i++) for (let j = 0; j < N0; j++) D[i * N + j] = D0[i * N0 + j];
  const sn = pts.map((p) => snap(p[0], p[1]));
  const k = N0, nk = sn[k];
  const row = new Float64Array(N), col = new Float64Array(N);
  if (nk.node >= 0) {
    dijkstra(nk.node, G.fwd, null); const f = G.dist.slice();
    dijkstra(nk.node, G.rev, null); const r = G.dist;
    for (let j = 0; j < N0; j++) {
      row[j] = sn[j].node >= 0 ? nk.off + f[sn[j].node] + sn[j].off : Infinity;
      col[j] = sn[j].node >= 0 ? sn[j].off + r[sn[j].node] + nk.off : Infinity;
    }
  }
  for (let j = 0; j < N0; j++) {
    const straight = hav(pts[k][0], pts[k][1], pts[j][0], pts[j][1]);
    const bad = nk.off > 1.5 || sn[j].off > 1.5;
    D[k * N + j] = Math.max(straight, !bad && isFinite(row[j]) ? row[j] : straight * circuity);
    D[j * N + k] = Math.max(straight, !bad && isFinite(col[j]) ? col[j] : straight * circuity);
  }
  return D;
}

function pathFor(a, b) {
  const sa = snap(a[0], a[1]), sb = snap(b[0], b[1]);
  if (sa.node < 0 || sb.node < 0 || sa.off > 1.5 || sb.off > 1.5) return null;
  const p = sa.node === sb.node ? [sa.node] : astar(sa.node, sb.node);
  if (!p) return null;
  const out = new Float64Array((p.length + 2) * 2);
  out[0] = a[0]; out[1] = a[1];
  p.forEach((v, i) => { out[2 + i * 2] = G.lat[v]; out[3 + i * 2] = G.lng[v]; });
  out[out.length - 2] = b[0]; out[out.length - 1] = b[1];
  return out;
}

self.onmessage = async (ev) => {
  const m = ev.data || {};
  try {
    if (m.type === 'load') {
      const key = [m.bbox.s, m.bbox.w, m.bbox.n, m.bbox.e].map((x) => x.toFixed(2)).join(',');
      let text = m.text || await cacheGet(key);
      const cached = !!text && !m.text;
      self.postMessage({ type: 'progress', id: m.id, stage: cached ? 'Reading streets saved on this device' : 'Downloading streets from OpenStreetMap' });
      if (!text) { text = await fetchOverpass(m.bbox, m.overpass); cachePut(key, text); }
      self.postMessage({ type: 'progress', id: m.id, stage: 'Building the street network' });
      const r = build(text);
      self.postMessage({ type: 'ready', id: m.id, nodes: r.nodes, edges: r.edges, segs: r.segs, cls: r.cls, cached }, [r.segs.buffer, r.cls.buffer]);
    } else if (!G) {
      throw new Error('Street network not loaded');
    } else if (m.type === 'matrix') {
      const { D, snapped } = matrixFor(m.points, m.circuity || 1.3);
      self.postMessage({ type: 'matrix', id: m.id, D, snapped }, [D.buffer]);
    } else if (m.type === 'extend') {
      const D = extend(m.points, m.D, m.circuity || 1.3);
      self.postMessage({ type: 'matrix', id: m.id, D }, [D.buffer]);
    } else if (m.type === 'paths') {
      const out = m.pairs.map((p) => pathFor([p[0], p[1]], [p[2], p[3]]));
      self.postMessage({ type: 'paths', id: m.id, paths: out });
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: m.id, message: String(e && e.message || e) });
  }
};
