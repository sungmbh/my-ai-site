/*
 * Kestrel routing core.
 * Vehicle routing with time windows, a mixed fleet (scooters, vans, trucks),
 * deliveries + pickups on the same trip, depot reloads, Taiwan overtime rules,
 * and live re-dispatch with locked (already driven) route prefixes.
 *
 * No dependencies. Works in the browser (window.Kestrel) and in Node (require).
 * Times are minutes after midnight. Money is NT$. Distances are km.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Kestrel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Every number here is an editable assumption, not a measured fact.
  const DEFAULT_SETTINGS = {
    circuity: 1.3,          // road km per straight-line km in a dense city grid
    reloadMin: 12,          // minutes at the depot between two trips
    latePerMin: 15,         // NT$ penalty per minute past a customer's window
    latePerStop: 150,       // NT$ penalty per late stop
    ot1Mult: 1.34,          // first 2 overtime hours (Labor Standards Act Art. 24 minimum)
    ot2Mult: 1.67,          // overtime beyond 2 hours
    maxDayMin: 720,         // 12 h daily cap incl. overtime (Art. 32)
    overDayPerMin: 200,     // NT$ penalty per minute beyond the daily cap
    fairnessPerHour: 60,    // NT$ per hour a shift deviates from the fleet mean
    unassignedPenalty: 8000,
    payMode: 'salaried',    // 'salaried': full shift is paid even if the driver finishes early
    workDaysPerMonth: 22,
  };

  // ---------------------------------------------------------------- utils
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  const EARTH_KM = 6371.0088;
  function haversineKm(aLat, aLng, bLat, bLng) {
    const r = Math.PI / 180;
    const dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function timeToMin(s) {
    if (typeof s === 'number') return s;
    const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(s || ''));
    if (!m) return NaN;
    return (+m[1]) * 60 + (+m[2]);
  }
  function minToTime(x) {
    if (!isFinite(x)) return '--:--';
    const t = Math.round(x);
    const h = Math.floor(t / 60), m = t % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  // ---------------------------------------------------------------- model
  /** `roadKm` (optional): an N×N Float64Array of real road distances in km, depot first, then stops in order. */
  function buildModel(problem, roadKm) {
    const settings = Object.assign({}, DEFAULT_SETTINGS, problem.settings || {});
    const stops = problem.stops;
    const n = stops.length, N = n + 1;
    const lat = new Float64Array(N), lng = new Float64Array(N);
    const kg = new Float64Array(N), isP = new Uint8Array(N), bulky = new Uint8Array(N);
    const twS = new Float64Array(N), twE = new Float64Array(N), svc = new Float64Array(N), rel = new Float64Array(N);
    lat[0] = +problem.depot.lat; lng[0] = +problem.depot.lng;
    twS[0] = 0; twE[0] = 1440;
    let maxKg = 1;
    for (let i = 0; i < n; i++) {
      const s = stops[i], k = i + 1;
      lat[k] = +s.lat; lng[k] = +s.lng; kg[k] = Math.max(0, +s.kg || 0);
      isP[k] = s.type === 'P' ? 1 : 0;
      bulky[k] = s.bulky ? 1 : 0;
      twS[k] = isFinite(s.twStart) ? s.twStart : 0;
      twE[k] = isFinite(s.twEnd) ? s.twEnd : 1440;
      svc[k] = isFinite(s.service) ? s.service : 5;
      rel[k] = isFinite(s.release) ? s.release : 0;
      if (kg[k] > maxKg) maxKg = kg[k];
    }
    const dist = new Float64Array(N * N);
    let maxDist = 0.001;
    const useRoads = !!(roadKm && roadKm.length === N * N);
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        let a, b;
        if (useRoads) { a = roadKm[i * N + j]; b = roadKm[j * N + i]; }
        else { a = b = haversineKm(lat[i], lng[i], lat[j], lng[j]) * settings.circuity; }
        dist[i * N + j] = a; dist[j * N + i] = b;
        if (a > maxDist) maxDist = a;
        if (b > maxDist) maxDist = b;
      }
    }
    return { problem, settings, vehicles: problem.vehicles, n, N, lat, lng, kg, isP, bulky, twS, twE, svc, rel, dist, maxDist, maxKg, roads: useRoads };
  }

  // ------------------------------------------------------ route evaluation
  const EMPTY = Object.freeze({ used: false, cost: 0, feasible: true, km: 0, workMin: 0, paidMin: 0, overtimeMin: 0,
    lateMin: 0, lateCount: 0, waitMin: 0, endT: 0, departDepot: 0, peak: 0, capOver: 0, bulkyViol: 0, co2: 0,
    laborCost: 0, kmCost: 0, fixedCost: 0, opCost: 0, trips: 0, stopCount: 0 });

  function shiftLen(veh) { return Math.max(0, veh.shiftEnd - veh.shiftStart); }
  function idleCost(m, v) {
    const veh = m.vehicles[v];
    return m.settings.payMode === 'salaried' ? shiftLen(veh) / 60 * veh.wageHr : 0;
  }

  /**
   * Evaluate one vehicle's route. `r` is array-like of node indices (0 = depot reload), `len` its length.
   * If `sched` is an array, it receives one entry per node: {node, dep, arr, start, end}.
   */
  function evalCore(m, v, r, len, sched) {
    if (len === 0) return EMPTY;
    const veh = m.vehicles[v], S = m.settings, N = m.N, d = m.dist;
    // capacity per trip: load leaves depot = trip deliveries; pickups add, deliveries subtract
    let capOver = 0, bulkyViol = 0, peak = 0, trips = 0, stopCount = 0;
    let tripDel = 0, rel = 0, maxRel = 0, tripHas = false;
    for (let k = 0; k <= len; k++) {
      const node = k < len ? r[k] : 0;
      if (node === 0) {
        if (tripHas) {
          trips++;
          const p = tripDel + maxRel;
          if (p > peak) peak = p;
          if (p > veh.capKg + 1e-9) capOver += p - veh.capKg;
        }
        tripDel = 0; rel = 0; maxRel = 0; tripHas = false;
        continue;
      }
      tripHas = true; stopCount++;
      if (m.isP[node]) { rel += m.kg[node]; if (rel > maxRel) maxRel = rel; }
      else { tripDel += m.kg[node]; rel -= m.kg[node]; }
      if (m.bulky[node] && !veh.bulkyOk) bulkyViol++;
    }
    // timeline
    const spd = Math.max(1, veh.speedKmh) / 60;
    let t = veh.shiftStart, prev = 0, km = 0, lateMin = 0, lateCount = 0, waitMin = 0, departDepot = veh.shiftStart;
    for (let k = 0; k < len; k++) {
      const node = r[k];
      let dep = t;
      if (m.rel[node] > dep) { waitMin += m.rel[node] - dep; dep = m.rel[node]; }
      const dk = d[prev * N + node];
      const arr = dep + dk / spd;
      km += dk;
      if (k === 0) departDepot = dep;
      let start, end;
      if (node === 0) { start = arr; end = arr + S.reloadMin; }
      else {
        start = arr < m.twS[node] ? m.twS[node] : arr;
        waitMin += start - arr;
        if (start > m.twE[node] + 1e-9) { lateMin += start - m.twE[node]; lateCount++; }
        end = start + m.svc[node];
      }
      if (sched) sched.push({ node, dep, arr, start, end });
      t = end; prev = node;
    }
    const back = d[prev * N];
    km += back;
    const endT = t + back / spd;
    const work = endT - veh.shiftStart;
    const over = Math.max(0, endT - veh.shiftEnd);
    const o1 = Math.min(over, 120), o2 = over - o1;
    const wpm = veh.wageHr / 60;
    const base = S.payMode === 'salaried' ? Math.max(work, shiftLen(veh)) : work;
    const labor = base * wpm + o1 * wpm * (S.ot1Mult - 1) + o2 * wpm * (S.ot2Mult - 1);
    const overDay = Math.max(0, work - S.maxDayMin);
    const kmCost = km * veh.costKm;
    const opCost = kmCost + labor + veh.fixedCost;
    const cost = opCost + lateMin * S.latePerMin + lateCount * S.latePerStop + overDay * S.overDayPerMin
      + capOver * 500 + bulkyViol * 20000;
    return { used: true, cost, feasible: capOver < 1e-9 && bulkyViol === 0, km, workMin: work, paidMin: base,
      overtimeMin: over, lateMin, lateCount, waitMin, endT, departDepot, peak, capOver, bulkyViol,
      co2: km * (veh.co2PerKm || 0), laborCost: labor, kmCost, fixedCost: veh.fixedCost, opCost, trips, stopCount };
  }

  function evalRoute(m, v, route) { return evalCore(m, v, route, route.length, null); }
  function routeDetail(m, v, route) {
    const sched = [];
    const res = evalCore(m, v, route, route.length, sched);
    return Object.assign({}, res, { schedule: sched });
  }

  let BUF = new Int32Array(512);
  function ensureBuf(n) { if (BUF.length < n) BUF = new Int32Array(n * 2); }
  function costInsert(m, v, route, pos, node, reload) {
    const L = route.length;
    ensureBuf(L + 2);
    let j = 0;
    for (let k = 0; k < pos; k++) BUF[j++] = route[k];
    if (reload) BUF[j++] = 0;
    BUF[j++] = node;
    for (let k = pos; k < L; k++) BUF[j++] = route[k];
    return evalCore(m, v, BUF, j, null);
  }

  // -------------------------------------------------------------- solution
  function newSolution(m) {
    const V = m.vehicles.length;
    const sol = { routes: [], locked: new Array(V).fill(0), pin: new Int16Array(m.N).fill(-1), unassigned: [], rc: [], total: 0 };
    for (let v = 0; v < V; v++) { sol.routes.push([]); sol.rc.push(EMPTY); }
    return sol;
  }
  function cloneSol(s) {
    return { routes: s.routes.map(r => r.slice()), locked: s.locked.slice(), pin: s.pin.slice(),
      unassigned: s.unassigned.slice(), rc: s.rc.slice(), total: s.total };
  }
  /** Re-attach a solution to a (possibly rebuilt) model: grows the pin array and re-evaluates every route. */
  function attach(m, s) {
    const out = cloneSol(s);
    if (out.pin.length < m.N) { const p = new Int16Array(m.N).fill(-1); p.set(out.pin); out.pin = p; }
    while (out.routes.length < m.vehicles.length) { out.routes.push([]); out.locked.push(0); out.rc.push(EMPTY); }
    if (out.routes.length > m.vehicles.length) {
      for (let v = m.vehicles.length; v < out.routes.length; v++) for (const x of out.routes[v]) if (x) out.unassigned.push(x);
      out.routes.length = m.vehicles.length; out.locked.length = m.vehicles.length; out.rc.length = m.vehicles.length;
    }
    for (let v = 0; v < out.routes.length; v++) out.rc[v] = evalRoute(m, v, out.routes[v]);
    out.total = planTotal(m, out);
    return out;
  }
  function refresh(m, sol, v) { sol.rc[v] = evalRoute(m, v, sol.routes[v]); }

  function planTotal(m, sol) {
    let total = 0, sum = 0, cnt = 0;
    for (let v = 0; v < sol.routes.length; v++) {
      const r = sol.rc[v];
      if (r.used) { total += r.cost; sum += r.workMin; cnt++; }
      else total += idleCost(m, v);
    }
    if (cnt > 1 && m.settings.fairnessPerHour > 0) {
      const mean = sum / cnt;
      let dev = 0;
      for (let v = 0; v < sol.routes.length; v++) if (sol.rc[v].used) dev += Math.abs(sol.rc[v].workMin - mean);
      total += dev / 60 * m.settings.fairnessPerHour;
    }
    total += sol.unassigned.length * m.settings.unassignedPenalty;
    return total;
  }

  /** Remove redundant depot markers after index `lock`. */
  function normalize(route, lock) {
    const out = route.slice(0, lock);
    for (let k = lock; k < route.length; k++) {
      const x = route[k];
      if (x === 0 && (out.length === 0 || out[out.length - 1] === 0)) continue;
      out.push(x);
    }
    while (out.length > lock && out[out.length - 1] === 0) out.pop();
    return out;
  }

  // ------------------------------------------------------------- insertion
  const NO_MOVE = Object.freeze({ delta: Infinity, pos: -1, reload: false, res: null });
  let DET = new Float64Array(256), POS = new Int32Array(256);

  function bestInsertInRoute(m, sol, v, node) {
    const veh = m.vehicles[v];
    const pin = sol.pin[node];
    if (pin >= 0 && pin !== v) return NO_MOVE;
    if (m.bulky[node] && !veh.bulkyOk) return NO_MOVE;
    if (m.kg[node] > veh.capKg) return NO_MOVE;
    const route = sol.routes[v], L = route.length, lock = sol.locked[v];
    const used = sol.rc[v].used;
    const base = used ? sol.rc[v].cost : idleCost(m, v);
    // Inserting a stop never shortens the day, removes lateness or frees capacity, so
    // detour km x cost/km (+ day cost for a vehicle not yet out) is a lower bound on the delta.
    const canPrune = !used || sol.rc[v].feasible;
    const floor = used ? 0 : veh.fixedCost;
    let best = NO_MOVE;
    // Granular search: rank positions by detour, fully evaluate at most K of them, cheapest first.
    const K = m.settings.granularK || 10;
    const cnt = L - lock + 1;
    if (DET.length < cnt) { DET = new Float64Array(cnt * 2); POS = new Int32Array(cnt * 2); }
    const N = m.N, d = m.dist;
    for (let i = 0; i < cnt; i++) {
      const pos = lock + i;
      const a = pos === 0 ? 0 : route[pos - 1], b = pos === L ? 0 : route[pos];
      DET[i] = d[a * N + node] + d[node * N + b] - d[a * N + b];
      POS[i] = pos;
    }
    const take = Math.min(K, cnt);
    for (let i = 0; i < take; i++) {           // partial selection sort: K smallest detours, in order
      let mi = i;
      for (let j = i + 1; j < cnt; j++) if (DET[j] < DET[mi]) mi = j;
      if (mi !== i) { let t = DET[i]; DET[i] = DET[mi]; DET[mi] = t; t = POS[i]; POS[i] = POS[mi]; POS[mi] = t; }
      if (canPrune && DET[i] * veh.costKm + floor >= best.delta) break;
      const pos = POS[i];
      let res = costInsert(m, v, route, pos, node, false);
      let reload = false;
      if (!res.feasible && res.capOver > 0 && pos > 0 && route[pos - 1] !== 0) {
        res = costInsert(m, v, route, pos, node, true);
        reload = true;
      }
      if (!res.feasible) continue;
      const delta = res.cost - base;
      if (delta < best.delta) best = { delta, pos, reload, res };
    }
    return best;
  }

  function doInsert(m, sol, v, node, pos, reload) {
    const r = sol.routes[v];
    if (reload) r.splice(pos, 0, 0, node); else r.splice(pos, 0, node);
    sol.routes[v] = normalize(r, sol.locked[v]);
    refresh(m, sol, v);
  }

  /** Regret-2 insertion of every node in `pool`. Nodes that fit nowhere go to sol.unassigned. */
  function repair(m, sol, pool, rng, noise) {
    const V = m.vehicles.length;
    pool = pool.slice();
    const best = pool.map(node => {
      const row = new Array(V);
      for (let v = 0; v < V; v++) row[v] = bestInsertInRoute(m, sol, v, node);
      return row;
    });
    while (pool.length) {
      let pick = -1, pickScore = -Infinity, pickV = -1;
      for (let i = 0; i < pool.length; i++) {
        let b1 = Infinity, b2 = Infinity, bv = -1;
        const row = best[i];
        for (let v = 0; v < V; v++) {
          let dlt = row[v].delta;
          if (dlt === Infinity) continue;
          if (noise) dlt *= 1 + noise * (2 * rng() - 1);
          if (dlt < b1) { b2 = b1; b1 = dlt; bv = v; } else if (dlt < b2) b2 = dlt;
        }
        let score;
        if (b1 === Infinity) score = 1e12;                 // nowhere to go: settle it now
        else if (b2 === Infinity) score = 1e9 - b1;         // only one vehicle can take it
        else score = (b2 - b1) - 1e-6 * b1;
        if (score > pickScore) { pickScore = score; pick = i; pickV = bv; }
      }
      const node = pool[pick];
      if (pickV < 0) {
        sol.unassigned.push(node);
      } else {
        const mv = best[pick][pickV];
        doInsert(m, sol, pickV, node, mv.pos, mv.reload);
      }
      pool.splice(pick, 1); best.splice(pick, 1);
      if (pickV >= 0) for (let i = 0; i < pool.length; i++) best[i][pickV] = bestInsertInRoute(m, sol, pickV, pool[i]);
    }
    sol.total = planTotal(m, sol);
    return sol;
  }

  function construct(m, base) {
    const sol = base ? cloneSol(base) : newSolution(m);
    const pool = [];
    if (!base) for (let k = 1; k < m.N; k++) pool.push(k);
    else { pool.push(...sol.unassigned); sol.unassigned = []; }
    return repair(m, sol, pool, null, 0);
  }

  // --------------------------------------------------------------- removal
  function removable(sol) {
    const out = [];
    for (let v = 0; v < sol.routes.length; v++) {
      const r = sol.routes[v];
      for (let k = sol.locked[v]; k < r.length; k++) if (r[k] !== 0) out.push(r[k]);
    }
    return out;
  }
  function removeNodes(m, sol, nodes) {
    const set = new Set(nodes);
    for (let v = 0; v < sol.routes.length; v++) {
      const r = sol.routes[v], lock = sol.locked[v];
      let changed = false;
      const kept = r.slice(0, lock);
      for (let k = lock; k < r.length; k++) { if (set.has(r[k])) changed = true; else kept.push(r[k]); }
      if (changed) { sol.routes[v] = normalize(kept, lock); refresh(m, sol, v); }
    }
    return nodes;
  }
  function pickSome(arr, q, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a.slice(0, q);
  }
  function randomRemoval(m, sol, q, rng) { return removeNodes(m, sol, pickSome(removable(sol), q, rng)); }

  function worstRemoval(m, sol, q, rng) {
    const cands = [];
    for (let v = 0; v < sol.routes.length; v++) {
      const r = sol.routes[v];
      for (let k = sol.locked[v]; k < r.length; k++) {
        if (r[k] === 0) continue;
        const without = r.slice(0, k).concat(r.slice(k + 1));
        const c = evalRoute(m, v, without).cost;
        cands.push({ node: r[k], gain: sol.rc[v].cost - c });
      }
    }
    cands.sort((a, b) => b.gain - a.gain);
    const chosen = [];
    while (chosen.length < q && cands.length) {
      const idx = Math.floor(Math.pow(rng(), 3) * cands.length);
      chosen.push(cands[idx].node); cands.splice(idx, 1);
    }
    return removeNodes(m, sol, chosen);
  }

  function shawRemoval(m, sol, q, rng) {
    const pool = removable(sol);
    if (!pool.length) return [];
    const seed = pool[Math.floor(rng() * pool.length)];
    const N = m.N;
    const scored = pool.filter(x => x !== seed).map(x => ({ x,
      r: m.dist[seed * N + x] / m.maxDist + 0.5 * Math.abs(m.twS[seed] - m.twS[x]) / 720
        + 0.3 * Math.abs(m.twE[seed] - m.twE[x]) / 720 + 0.2 * Math.abs(m.kg[seed] - m.kg[x]) / m.maxKg }));
    scored.sort((a, b) => a.r - b.r);
    const chosen = [seed];
    while (chosen.length < q && scored.length) {
      const idx = Math.floor(Math.pow(rng(), 4) * scored.length);
      chosen.push(scored[idx].x); scored.splice(idx, 1);
    }
    return removeNodes(m, sol, chosen);
  }

  function routeRemoval(m, sol, q, rng) {
    const vs = [];
    for (let v = 0; v < sol.routes.length; v++) if (sol.routes[v].length > sol.locked[v]) vs.push(v);
    if (!vs.length) return [];
    const v = vs[Math.floor(rng() * vs.length)];
    const r = sol.routes[v];
    const chosen = r.slice(sol.locked[v]).filter(x => x !== 0);
    if (chosen.length < q) {
      const rest = removable(sol).filter(x => !chosen.includes(x));
      chosen.push(...pickSome(rest, Math.max(0, Math.floor((q - chosen.length) / 2)), rng));
    }
    return removeNodes(m, sol, chosen);
  }

  // ---------------------------------------------------------- local search
  function intraLS(m, sol, v) {
    let route = sol.routes[v];
    const lock = sol.locked[v];
    if (route.length - lock < 2) return false;
    let cur = sol.rc[v].cost, any = false, improved = true, passes = 0;
    const L = route.length;
    ensureBuf(L + 2);
    while (improved && passes++ < 25) {
      improved = false;
      // 2-opt: reverse route[i..j]
      for (let i = lock; i < L - 1 && !improved; i++) {
        for (let j = i + 1; j < L && !improved; j++) {
          let w = 0;
          for (let k = 0; k < i; k++) BUF[w++] = route[k];
          for (let k = j; k >= i; k--) BUF[w++] = route[k];
          for (let k = j + 1; k < L; k++) BUF[w++] = route[k];
          const res = evalCore(m, v, BUF, w, null);
          if (res.feasible && res.cost < cur - 1e-6) { route = Array.from(BUF.subarray(0, w)); cur = res.cost; improved = any = true; }
        }
      }
      // or-opt: move a segment of 1..3 nodes elsewhere in the same route
      for (let seg = 1; seg <= 3 && !improved; seg++) {
        for (let i = lock; i + seg <= L && !improved; i++) {
          const rest = route.slice(0, i).concat(route.slice(i + seg));
          const piece = route.slice(i, i + seg);
          for (let p = lock; p <= rest.length && !improved; p++) {
            if (p === i) continue;
            let w = 0;
            for (let k = 0; k < p; k++) BUF[w++] = rest[k];
            for (const x of piece) BUF[w++] = x;
            for (let k = p; k < rest.length; k++) BUF[w++] = rest[k];
            const res = evalCore(m, v, BUF, w, null);
            if (res.feasible && res.cost < cur - 1e-6) { route = Array.from(BUF.subarray(0, w)); cur = res.cost; improved = any = true; }
          }
        }
      }
    }
    if (any) { sol.routes[v] = normalize(route, lock); refresh(m, sol, v); }
    return any;
  }
  function localSearch(m, sol) {
    for (let v = 0; v < sol.routes.length; v++) intraLS(m, sol, v);
    sol.total = planTotal(m, sol);
    return sol;
  }

  // ------------------------------------------------------------------ ALNS
  const DESTROY = [randomRemoval, worstRemoval, shawRemoval, routeRemoval];
  const DESTROY_NAMES = ['random', 'worst', 'related', 'route'];

  function roulette(w, rng) {
    let s = 0; for (const x of w) s += x;
    let r = rng() * s;
    for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return i; }
    return w.length - 1;
  }

  /**
   * Adaptive large neighbourhood search with simulated-annealing acceptance.
   * Call step(k) repeatedly; read .best. Deterministic for a given seed.
   */
  function createSearch(m, init, opts) {
    opts = opts || {};
    const rng = mulberry32(opts.seed == null ? 7 : opts.seed);
    const planned = opts.iterations || 2500;
    let cur = cloneSol(init);
    cur.total = planTotal(m, cur);
    localSearch(m, cur);
    let best = cloneSol(cur);
    const T0 = Math.max(1, 0.015 * cur.total / Math.LN2), Tend = T0 * 0.002;
    const w = [1, 1, 1, 1], score = [0, 0, 0, 0], uses = [0, 0, 0, 0];
    let iter = 0;
    const history = [best.total];
    function step(k) {
      for (let s = 0; s < k && iter < planned; s++, iter++) {
        const T = T0 * Math.pow(Tend / T0, iter / planned);
        const cand = cloneSol(cur);
        const nRem = removable(cand).length;
        if (!nRem) { iter = planned; break; }
        const lo = Math.max(2, Math.floor(0.05 * nRem)), hi = Math.max(lo + 1, Math.min(25, Math.floor(0.25 * nRem)));
        const q = lo + Math.floor(rng() * (hi - lo));
        const op = roulette(w, rng);
        const removed = DESTROY[op](m, cand, q, rng);
        const pool = removed.concat(cand.unassigned);
        cand.unassigned = [];
        repair(m, cand, pool, rng, rng() < 0.5 ? 0.15 : 0);
        let sc = 0;
        if (cand.total < best.total - 1e-6) {
          localSearch(m, cand);
          best = cloneSol(cand); cur = cand; sc = 33;
        } else if (cand.total < cur.total - 1e-6) { cur = cand; sc = 9; }
        else if (rng() < Math.exp(-(cand.total - cur.total) / T)) { cur = cand; sc = 13; }
        score[op] += sc; uses[op]++;
        if ((iter + 1) % 100 === 0) {
          for (let i = 0; i < w.length; i++) {
            if (uses[i]) w[i] = Math.max(0.05, 0.85 * w[i] + 0.15 * score[i] / uses[i]);
            score[i] = 0; uses[i] = 0;
          }
          history.push(best.total);
        }
      }
      return { iter, planned, done: iter >= planned, best };
    }
    return { step, get best() { return best; }, get iter() { return iter; }, planned, history,
      get weights() { return DESTROY_NAMES.map((n, i) => [n, w[i]]); } };
  }

  /** Convenience: construct + search for a fixed number of iterations. */
  function optimize(m, opts) {
    const init = opts && opts.from ? attach(m, opts.from) : construct(m);
    const s = createSearch(m, init, opts);
    while (!s.step(200).done) { /* run to completion */ }
    return s.best;
  }

  // ------------------------------------------------------------ summaries
  function planSummary(m, sol) {
    const out = { opCost: 0, km: 0, workMin: 0, lateCount: 0, lateMin: 0, overtimeMin: 0, co2: 0, vehiclesUsed: 0,
      kmCost: 0, laborCost: 0, fixedCost: 0, unassigned: sol.unassigned.length, stops: 0, objective: planTotal(m, sol), routes: [] };
    for (let v = 0; v < sol.routes.length; v++) {
      const r = sol.rc[v];
      const veh = m.vehicles[v];
      if (r.used) {
        out.opCost += r.opCost; out.km += r.km; out.workMin += r.workMin; out.lateCount += r.lateCount;
        out.lateMin += r.lateMin; out.overtimeMin += r.overtimeMin; out.co2 += r.co2; out.vehiclesUsed++;
        out.kmCost += r.kmCost; out.laborCost += r.laborCost; out.fixedCost += r.fixedCost; out.stops += r.stopCount;
      } else {
        const idle = idleCost(m, v);
        out.opCost += idle; out.laborCost += idle;
      }
      out.routes.push({ v, id: veh.id, name: veh.name, res: r });
    }
    return out;
  }

  // ------------------------------------------------------------ live mode
  /**
   * Freeze everything a vehicle has already done (or is driving toward) at time t.
   * Deliveries still on board a vehicle that has left are pinned to that vehicle.
   */
  function lockAt(m, sol, t) {
    const s = cloneSol(sol);
    s.pin = new Int16Array(m.N).fill(-1);
    for (let v = 0; v < s.routes.length; v++) {
      let route = normalize(s.routes[v], 0);
      s.routes[v] = route;
      if (!route.length) { s.locked[v] = 0; s.rc[v] = EMPTY; continue; }
      const det = routeDetail(m, v, route);
      const sch = det.schedule;
      let k = 0;
      while (k < route.length && sch[k].dep <= t) k++;
      if (k === 0) s.locked[v] = 0;
      else if (k === route.length && t >= sch[k - 1].end) { route.push(0); s.locked[v] = route.length; }
      else s.locked[v] = k;
      if (k > 0) {
        for (let j = s.locked[v]; j < route.length && route[j] !== 0; j++) if (!m.isP[route[j]]) s.pin[route[j]] = v;
      }
      refresh(m, s, v);
    }
    s.total = planTotal(m, s);
    return s;
  }

  /** Where vehicle v is at time t: {lat, lng, state, node}. */
  function positionAt(m, v, route, t) {
    const veh = m.vehicles[v];
    const at = (k) => ({ lat: m.lat[k], lng: m.lng[k] });
    if (!route.length) return Object.assign(at(0), { state: 'idle', node: 0 });
    const det = routeDetail(m, v, route);
    let prev = 0;
    if (t < det.departDepot) return Object.assign(at(0), { state: t < veh.shiftStart ? 'off' : 'loading', node: 0 });
    for (const e of det.schedule) {
      if (t < e.arr) {
        const f = e.arr > e.dep ? Math.max(0, (t - e.dep) / (e.arr - e.dep)) : 1;
        if (t < e.dep) return Object.assign(at(prev), { state: 'waiting', node: prev });
        return { lat: m.lat[prev] + (m.lat[e.node] - m.lat[prev]) * f, lng: m.lng[prev] + (m.lng[e.node] - m.lng[prev]) * f, state: 'driving', node: e.node };
      }
      if (t < e.end) return Object.assign(at(e.node), { state: e.node === 0 ? 'reloading' : 'at stop', node: e.node });
      prev = e.node;
    }
    const last = det.schedule[det.schedule.length - 1];
    if (t < det.endT) {
      const f = (t - last.end) / Math.max(1e-6, det.endT - last.end);
      return { lat: m.lat[prev] + (m.lat[0] - m.lat[prev]) * f, lng: m.lng[prev] + (m.lng[0] - m.lng[prev]) * f, state: 'returning', node: 0 };
    }
    return Object.assign(at(0), { state: 'done', node: 0 });
  }

  /** Ranked ways to slot `node` into a locked plan. */
  function insertionOptions(m, lockedSol, node) {
    const before = planTotal(m, lockedSol);
    const opts = [];
    for (let v = 0; v < lockedSol.routes.length; v++) {
      const mv = bestInsertInRoute(m, lockedSol, v, node);
      if (mv.delta === Infinity) continue;
      const trial = cloneSol(lockedSol);
      doInsert(m, trial, v, node, mv.pos, mv.reload);
      trial.unassigned = trial.unassigned.filter(x => x !== node);
      trial.total = planTotal(m, trial);
      const det = routeDetail(m, v, trial.routes[v]);
      const e = det.schedule.find(x => x.node === node);
      const prevRes = lockedSol.rc[v];
      opts.push({ v, pos: mv.pos, reload: mv.reload, planDelta: trial.total - before,
        opDelta: det.opCost - (prevRes.used ? prevRes.opCost : idleCost(m, v)),
        kmDelta: det.km - prevRes.km, eta: e ? e.start : NaN, late: e ? Math.max(0, e.start - m.twE[node]) : 0,
        overtimeMin: det.overtimeMin, newVehicle: !prevRes.used, sol: trial });
    }
    opts.sort((a, b) => a.planDelta - b.planDelta);
    return opts;
  }

  // ------------------------------------------------- as-driven (baseline)
  /** Turn visit orders per vehicle into routes, adding a depot reload wherever the load would overflow. */
  function routesFromSequences(m, seqs) {
    const sol = newSolution(m);
    const seen = new Set();
    for (let v = 0; v < m.vehicles.length; v++) {
      const cap = m.vehicles[v].capKg;
      const seq = (seqs[v] || []).filter(x => x > 0 && x < m.N && !seen.has(x));
      seq.forEach(x => seen.add(x));
      const route = [];
      let tripDel = 0, rel = 0, maxRel = 0, has = false;
      for (const x of seq) {
        let nd = tripDel, nr = rel, nm = maxRel;
        if (m.isP[x]) { nr += m.kg[x]; if (nr > nm) nm = nr; } else { nd += m.kg[x]; nr -= m.kg[x]; }
        if (has && nd + nm > cap) {
          route.push(0);
          tripDel = 0; rel = 0; maxRel = 0;
          if (m.isP[x]) { rel = m.kg[x]; maxRel = rel; } else { tripDel = m.kg[x]; rel = -m.kg[x]; }
        } else { tripDel = nd; rel = nr; maxRel = nm; }
        route.push(x); has = true;
      }
      sol.routes[v] = route;
      refresh(m, sol, v);
    }
    for (let k = 1; k < m.N; k++) if (!seen.has(k)) sol.unassigned.push(k);
    sol.total = planTotal(m, sol);
    return sol;
  }

  function nearestOrder(m, nodes, from) {
    const left = nodes.slice(), out = [];
    let cur = from;
    while (left.length) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < left.length; i++) { const dd = m.dist[cur * m.N + left[i]]; if (dd < bd) { bd = dd; bi = i; } }
      cur = left[bi]; out.push(cur); left.splice(bi, 1);
    }
    return out;
  }

  /**
   * A plausible manual dispatch: fixed district territories per driver, parcels over `heavyKg` from scooter
   * districts to a backup van, bulky items to the truck,
   * morning windows first, then nearest-next, pickups at the end of the day.
   */
  function manualDispatch(m, territory, bulkyVehicleId, backupVehicleId, heavyKg) {
    heavyKg = heavyKg == null ? 20 : heavyKg;
    const idx = new Map(m.vehicles.map((v, i) => [v.id, i]));
    const buckets = m.vehicles.map(() => []);
    for (let k = 1; k < m.N; k++) {
      const st = m.problem.stops[k - 1];
      let vid = territory[st.zone];
      let v = idx.has(vid) ? idx.get(vid) : 0;
      const tooBig = m.bulky[k] && !m.vehicles[v].bulkyOk;
      // dispatchers keep heavy parcels off scooters: they go to the city backup van, bulky ones to the truck
      if (!tooBig && m.vehicles[v].kind === 'scooter' && m.kg[k] > heavyKg && idx.has(backupVehicleId)) v = idx.get(backupVehicleId);
      if (tooBig || m.kg[k] > m.vehicles[v].capKg) v = idx.get(bulkyVehicleId) ?? v;
      buckets[v].push(k);
    }
    const seqs = buckets.map(nodes => {
      const morning = nodes.filter(k => !m.isP[k] && m.twE[k] <= 12 * 60);
      const rest = nodes.filter(k => !m.isP[k] && m.twE[k] > 12 * 60);
      const picks = nodes.filter(k => m.isP[k]);
      const a = nearestOrder(m, morning, 0);
      const b = nearestOrder(m, rest, a.length ? a[a.length - 1] : 0);
      const c = nearestOrder(m, picks, b.length ? b[b.length - 1] : (a.length ? a[a.length - 1] : 0));
      return a.concat(b, c);
    });
    return routesFromSequences(m, seqs);
  }

  // ---------------------------------------------------------- sample data
  // Approximate district centres. Synthetic demo data, not real customers.
  const KAOHSIUNG_ZONES = [
    { id: 'zuoying', en: 'Zuoying', zh: '左營', lat: 22.687, lng: 120.296, w: 12 },
    { id: 'nanzi', en: 'Nanzi', zh: '楠梓', lat: 22.727, lng: 120.311, w: 9 },
    { id: 'gushan', en: 'Gushan', zh: '鼓山', lat: 22.651, lng: 120.281, w: 9 },
    { id: 'sanmin', en: 'Sanmin', zh: '三民', lat: 22.648, lng: 120.318, w: 15 },
    { id: 'xinxing', en: 'Xinxing', zh: '新興', lat: 22.630, lng: 120.307, w: 8 },
    { id: 'qianjin', en: 'Qianjin', zh: '前金', lat: 22.626, lng: 120.294, w: 6 },
    { id: 'lingya', en: 'Lingya', zh: '苓雅', lat: 22.620, lng: 120.322, w: 12 },
    { id: 'qianzhen', en: 'Qianzhen', zh: '前鎮', lat: 22.596, lng: 120.315, w: 11 },
    { id: 'xiaogang', en: 'Xiaogang', zh: '小港', lat: 22.566, lng: 120.352, w: 8 },
    { id: 'fengshan', en: 'Fengshan', zh: '鳳山', lat: 22.626, lng: 120.358, w: 14 },
    { id: 'niaosong', en: 'Niaosong', zh: '鳥松', lat: 22.660, lng: 120.366, w: 5 },
    { id: 'renwu', en: 'Renwu', zh: '仁武', lat: 22.700, lng: 120.349, w: 5 },
  ];
  const SAMPLE_TERRITORY = {
    xinxing: 'S1', qianjin: 'S1', lingya: 'S1',
    sanmin: 'S2', gushan: 'S2',
    qianzhen: 'S3', xiaogang: 'S3',
    zuoying: 'V1', nanzi: 'V1',
    fengshan: 'V2', niaosong: 'V2',
    renwu: 'V3',
  };
  const BUSINESSES = ['bakery', 'pharmacy', 'tea shop', 'clinic', 'hardware store', 'convenience store', 'office',
    'restaurant', 'salon', 'bike shop', 'school canteen', 'print shop', 'phone repair', 'florist', 'gym', 'hotel'];

  function sampleFleet() {
    const scooter = (id, n) => ({ id, name: 'Scooter ' + n, kind: 'scooter', capKg: 60, bulkyOk: false, costKm: 1.6,
      wageHr: 240, fixedCost: 120, speedKmh: 24, shiftStart: 510, shiftEnd: 1050, co2PerKm: 0.06 });
    const van = (id, n) => ({ id, name: 'Van ' + n, kind: 'van', capKg: 900, bulkyOk: true, costKm: 4.8,
      wageHr: 280, fixedCost: 850, speedKmh: 21, shiftStart: 480, shiftEnd: 1020, co2PerKm: 0.24 });
    return [scooter('S1', 1), scooter('S2', 2), scooter('S3', 3), van('V1', 1), van('V2', 2), van('V3', 3), van('V4', 4),
      { id: 'T1', name: 'Truck 3.5t', kind: 'truck', capKg: 1800, bulkyOk: true, costKm: 7.2, wageHr: 300, fixedCost: 1300,
        speedKmh: 18, shiftStart: 450, shiftEnd: 990, co2PerKm: 0.38 }];
  }

  function sampleProblem(seed, nStops) {
    const rng = mulberry32(seed == null ? 2026 : seed);
    nStops = nStops || 110;
    const totalW = KAOHSIUNG_ZONES.reduce((a, z) => a + z.w, 0);
    const stops = [];
    for (let i = 0; i < nStops; i++) {
      let r = rng() * totalW, zone = KAOHSIUNG_ZONES[0];
      for (const z of KAOHSIUNG_ZONES) { r -= z.w; if (r <= 0) { zone = z; break; } }
      const lat = zone.lat + gauss(rng) * 0.0065, lng = zone.lng + gauss(rng) * 0.0065;
      const isPickup = rng() < 0.22;
      let kg, bulky = false, service;
      const roll = rng();
      if (isPickup) { kg = Math.round(2 + rng() * 30); service = 4 + Math.round(rng() * 4); }
      else if (roll < 0.74) { kg = Math.round(1 + rng() * 11); service = 4 + Math.round(rng() * 3); }
      else if (roll < 0.9) { kg = Math.round(15 + rng() * 40); service = 8 + Math.round(rng() * 4); }
      else { kg = Math.round(70 + rng() * 150); bulky = true; service = 15 + Math.round(rng() * 10); }
      const w = rng();
      let twStart, twEnd;
      if (isPickup) { twStart = 13 * 60; twEnd = 17 * 60 + 30; }
      else if (w < 0.35) { twStart = 9 * 60; twEnd = 17 * 60; }
      else if (w < 0.65) { twStart = 9 * 60; twEnd = 12 * 60; }
      else if (w < 0.85) { twStart = 13 * 60; twEnd = 17 * 60; }
      else { twStart = (9 + Math.floor(rng() * 7)) * 60; twEnd = twStart + 120; }
      const biz = BUSINESSES[Math.floor(rng() * BUSINESSES.length)];
      stops.push({ id: (isPickup ? 'P' : 'D') + String(101 + i), name: zone.en + ' ' + biz, zone: zone.id,
        lat: +lat.toFixed(5), lng: +lng.toFixed(5), kg, type: isPickup ? 'P' : 'D', bulky, twStart, twEnd, service });
    }
    return { name: 'Sample day · Kaohsiung (synthetic)', depot: { name: 'Qianzhen warehouse', lat: 22.588, lng: 120.331 },
      stops, vehicles: sampleFleet(), settings: {}, zones: KAOHSIUNG_ZONES, territory: SAMPLE_TERRITORY, bulkyVehicle: 'T1',
      backupVehicle: 'V4' };
  }

  // ------------------------------------------------------------------ CSV
  function parseCSV(text) {
    const rows = [];
    let row = [], f = '', q = false;
    text = String(text).replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = '';
        if (row.some(x => x.trim() !== '')) rows.push(row);
        row = [];
      } else f += c;
    }
    row.push(f);
    if (row.some(x => x.trim() !== '')) rows.push(row);
    return rows;
  }
  function csvCell(x) {
    const s = x == null ? '' : String(x);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const CSV_HEADER = ['id', 'name', 'lat', 'lng', 'kg', 'type', 'bulky', 'tw_start', 'tw_end', 'service_min', 'driver', 'seq'];

  /** Stops (+ optional as-driven driver/seq) from CSV text. Returns {stops, depot, seqByDriver, warnings}. */
  function stopsFromCSV(text) {
    const rows = parseCSV(text);
    if (rows.length < 2) throw new Error('The file needs a header row and at least one stop.');
    const head = rows[0].map(h => h.trim().toLowerCase());
    const col = (name) => head.indexOf(name);
    if (col('lat') < 0 || col('lng') < 0) throw new Error('Missing "lat" and "lng" columns. Row 1 must be the header.');
    const warnings = [];
    const stops = [];
    let depot = null;
    const seqByDriver = {};
    rows.slice(1).forEach((r, i) => {
      const get = (n) => (col(n) >= 0 ? (r[col(n)] || '').trim() : '');
      const lat = parseFloat(get('lat')), lng = parseFloat(get('lng'));
      if (!isFinite(lat) || !isFinite(lng)) { warnings.push('Row ' + (i + 2) + ': skipped, lat/lng not numbers.'); return; }
      const type = (get('type') || 'D').toUpperCase();
      if (type === 'DEPOT') { depot = { name: get('name') || 'Depot', lat, lng }; return; }
      const tws = get('tw_start') ? timeToMin(get('tw_start')) : 0;
      const twe = get('tw_end') ? timeToMin(get('tw_end')) : 1440;
      if (!isFinite(tws) || !isFinite(twe)) warnings.push('Row ' + (i + 2) + ': time window not HH:MM, ignored.');
      const st = { id: get('id') || ('S' + (i + 1)), name: get('name') || get('id') || ('Stop ' + (i + 1)), lat, lng,
        kg: parseFloat(get('kg')) || 0, type: type === 'P' ? 'P' : 'D', bulky: /^(1|y|yes|true)$/i.test(get('bulky')),
        twStart: isFinite(tws) ? tws : 0, twEnd: isFinite(twe) ? twe : 1440,
        service: isFinite(parseFloat(get('service_min'))) ? parseFloat(get('service_min')) : 5 };
      stops.push(st);
      const drv = get('driver');
      if (drv) {
        (seqByDriver[drv] = seqByDriver[drv] || []).push({ idx: stops.length, seq: parseFloat(get('seq')), row: i });
      }
    });
    for (const k of Object.keys(seqByDriver)) {
      seqByDriver[k].sort((a, b) => (isFinite(a.seq) && isFinite(b.seq) ? a.seq - b.seq : a.row - b.row));
      seqByDriver[k] = seqByDriver[k].map(x => x.idx);
    }
    if (!stops.length) throw new Error('No usable stops found.');
    return { stops, depot, seqByDriver, warnings };
  }

  function stopsToCSV(problem, sol) {
    const lines = [CSV_HEADER.join(',')];
    lines.push([ 'DEPOT', problem.depot.name, problem.depot.lat, problem.depot.lng, '', 'DEPOT', '', '', '', '', '', '' ].map(csvCell).join(','));
    const drv = new Map();
    if (sol) sol.routes.forEach((r, v) => { let s = 0; r.forEach(x => { if (x) drv.set(x, [problem.vehicles[v].id, ++s]); }); });
    problem.stops.forEach((s, i) => {
      const a = drv.get(i + 1) || ['', ''];
      lines.push([s.id, s.name, s.lat, s.lng, s.kg, s.type, s.bulky ? 1 : 0, minToTime(s.twStart), minToTime(s.twEnd), s.service, a[0], a[1]].map(csvCell).join(','));
    });
    return lines.join('\n');
  }

  /** Google Maps direction links for a route, split into legs of at most 10 points. */
  function mapsLinks(m, route) {
    const pts = [0].concat(route, [0]).map(k => m.lat[k].toFixed(5) + ',' + m.lng[k].toFixed(5));
    const links = [];
    for (let i = 0; i < pts.length - 1; i += 9) {
      const leg = pts.slice(i, i + 10);
      const u = 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + encodeURIComponent(leg[0]) +
        '&destination=' + encodeURIComponent(leg[leg.length - 1]) +
        (leg.length > 2 ? '&waypoints=' + encodeURIComponent(leg.slice(1, -1).join('|')) : '');
      links.push(u);
    }
    return links;
  }

  return { DEFAULT_SETTINGS, mulberry32, haversineKm, timeToMin, minToTime, buildModel, evalRoute, routeDetail,
    newSolution, cloneSol, attach, planTotal, planSummary, normalize, construct, repair, createSearch, optimize,
    localSearch, lockAt, positionAt, insertionOptions, routesFromSequences, manualDispatch, sampleProblem, sampleFleet,
    KAOHSIUNG_ZONES, parseCSV, stopsFromCSV, stopsToCSV, mapsLinks, idleCost };
});
