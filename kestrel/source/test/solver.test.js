// Run with: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../solver.js');

// A tiny hand-checkable world: depot at origin, stops on a line east of it.
// 0.009 deg of longitude at the equator is ~1.0 km.
function tiny(stops, vehicles, settings) {
  return K.buildModel({
    depot: { lat: 0, lng: 0 },
    stops,
    vehicles: vehicles || [{ id: 'A', name: 'A', kind: 'van', capKg: 100, bulkyOk: true, costKm: 1, wageHr: 60,
      fixedCost: 0, speedKmh: 60, shiftStart: 480, shiftEnd: 1020, co2PerKm: 0.1 }],
    settings: Object.assign({ circuity: 1, fairnessPerHour: 0, payMode: 'hourly' }, settings || {}),
  });
}
const stop = (id, lng, extra) => Object.assign({ id, name: id, lat: 0, lng, kg: 10, type: 'D', bulky: false,
  twStart: 0, twEnd: 1440, service: 0 }, extra || {});

test('haversine: one degree of latitude is about 111.2 km', () => {
  const d = K.haversineKm(22, 120, 23, 120);
  assert.ok(Math.abs(d - 111.2) < 0.3, String(d));
});

test('time helpers round-trip', () => {
  assert.equal(K.timeToMin('08:30'), 510);
  assert.equal(K.minToTime(510), '08:30');
  assert.ok(Number.isNaN(K.timeToMin('8h30')));
});

test('route evaluation: distance, timing, waiting and lateness', () => {
  const m = tiny([stop('a', 0.09, { twStart: 600, twEnd: 700, service: 10 }), stop('b', 0.18, { twEnd: 605 })]);
  const det = K.routeDetail(m, 0, [1, 2]);
  const kmA = K.haversineKm(0, 0, 0, 0.09);
  assert.ok(Math.abs(det.km - 4 * kmA) < 1e-6);            // out 2 legs, back 2 legs
  const a = det.schedule[0], b = det.schedule[1];
  assert.ok(Math.abs(a.arr - (480 + kmA)) < 1e-6);         // 60 km/h -> 1 min per km
  assert.equal(a.start, 600);                              // waits for the window
  assert.equal(a.end, 610);
  assert.ok(b.start > 605);
  assert.equal(det.lateCount, 1);
  assert.ok(Math.abs(det.lateMin - (b.start - 605)) < 1e-9);
  assert.ok(det.feasible);
});

test('capacity: pickups after deliveries share the same space', () => {
  const m = tiny([stop('d', 0.05, { kg: 80 }), stop('p', 0.06, { kg: 50, type: 'P' })]);
  // deliver 80 first (load 80 -> 0), then pick up 50: peak 80, fits in 100
  assert.ok(K.evalRoute(m, 0, [1, 2]).feasible);
  // pick up first: 80 + 50 = 130 on board -> over capacity
  const bad = K.evalRoute(m, 0, [2, 1]);
  assert.equal(bad.feasible, false);
  assert.equal(bad.capOver, 30);
  // a depot reload splits the trip and fixes it
  assert.ok(K.evalRoute(m, 0, [2, 0, 1]).feasible);
});

test('bulky items never go on a vehicle that cannot carry them', () => {
  const p = K.sampleProblem(11, 60);
  const m = K.buildModel(p);
  const sol = K.optimize(m, { seed: 3, iterations: 300 });
  sol.routes.forEach((r, v) => {
    const veh = m.vehicles[v];
    for (const x of r) if (x && m.bulky[x]) assert.ok(veh.bulkyOk, `${veh.name} got bulky stop ${x}`);
    assert.ok(sol.rc[v].feasible, `${veh.name} route infeasible`);
  });
});

test('every stop is served exactly once', () => {
  const p = K.sampleProblem(5, 80);
  const m = K.buildModel(p);
  const sol = K.optimize(m, { seed: 9, iterations: 400 });
  const seen = new Map();
  sol.routes.forEach(r => r.forEach(x => { if (x) seen.set(x, (seen.get(x) || 0) + 1); }));
  sol.unassigned.forEach(x => seen.set(x, (seen.get(x) || 0) + 1));
  for (let k = 1; k < m.N; k++) assert.equal(seen.get(k), 1, 'stop ' + k);
  assert.equal(sol.unassigned.length, 0);
});

test('search beats construction and the simulated manual plan on the sample day', () => {
  const p = K.sampleProblem();
  const m = K.buildModel(p);
  const manual = K.manualDispatch(m, p.territory, p.bulkyVehicle, p.backupVehicle);
  const init = K.construct(m);
  const best = K.optimize(m, { seed: 7, iterations: 800 });
  assert.ok(best.total < init.total, `${best.total} !< ${init.total}`);
  assert.ok(best.total < manual.total, `${best.total} !< ${manual.total}`);
});

test('search is deterministic for a seed', () => {
  const p = K.sampleProblem(3, 50);
  const a = K.optimize(K.buildModel(p), { seed: 42, iterations: 300 });
  const b = K.optimize(K.buildModel(p), { seed: 42, iterations: 300 });
  assert.deepEqual(a.routes, b.routes);
});

test('manual dispatch keeps heavy parcels off scooters', () => {
  const p = K.sampleProblem();
  const m = K.buildModel(p);
  const manual = K.manualDispatch(m, p.territory, p.bulkyVehicle, p.backupVehicle);
  manual.routes.forEach((r, v) => {
    if (m.vehicles[v].kind !== 'scooter') return;
    for (const x of r) if (x) assert.ok(m.kg[x] <= 20, `scooter got ${m.kg[x]} kg`);
  });
});

test('live: locked prefix never changes and loaded deliveries stay on their vehicle', () => {
  const p = K.sampleProblem();
  let m = K.buildModel(p);
  const plan = K.optimize(m, { seed: 7, iterations: 400 });
  const t = 13 * 60;
  // add a pickup request created at 13:00
  p.stops.push({ id: 'P900', name: 'Urgent pickup', lat: 22.63, lng: 120.31, kg: 8, type: 'P', bulky: false,
    twStart: t, twEnd: t + 120, service: 5, release: t });
  m = K.buildModel(p);
  const locked = K.lockAt(m, K.attach(m, plan), t);
  const newNode = m.N - 1;
  const opts = K.insertionOptions(m, locked, newNode);
  assert.ok(opts.length > 0);
  for (const o of opts) {
    assert.ok(o.eta >= t, 'cannot arrive before the request exists');
    assert.ok(o.pos >= locked.locked[o.v]);
  }
  const chosen = K.attach(m, opts[0].sol);
  chosen.locked = locked.locked.slice(); chosen.pin = locked.pin.slice();
  const s = K.createSearch(m, chosen, { seed: 1, iterations: 300 });
  while (!s.step(100).done) {}
  const after = s.best;
  for (let v = 0; v < after.routes.length; v++) {
    assert.deepEqual(after.routes[v].slice(0, locked.locked[v]), locked.routes[v].slice(0, locked.locked[v]));
  }
  for (let k = 1; k < m.N; k++) {
    if (locked.pin[k] < 0) continue;
    assert.ok(after.routes[locked.pin[k]].includes(k), `pinned stop ${k} moved off its vehicle`);
  }
  const all = after.routes.flat().filter(Boolean);
  assert.ok(all.includes(newNode));
});

test('live: vehicle positions follow the schedule', () => {
  const m = tiny([stop('a', 0.09, { service: 10 })]);
  assert.equal(K.positionAt(m, 0, [1], 400).state, 'off');
  const mid = K.positionAt(m, 0, [1], 482);
  assert.equal(mid.state, 'driving');
  assert.ok(mid.lng > 0 && mid.lng < 0.09);
  assert.equal(K.positionAt(m, 0, [1], 495).state, 'at stop');
  assert.equal(K.positionAt(m, 0, [1], 600).state, 'done');
});

test('salaried pay: an idle driver still costs the full shift', () => {
  const veh = [{ id: 'A', name: 'A', kind: 'van', capKg: 100, bulkyOk: true, costKm: 1, wageHr: 60, fixedCost: 0,
    speedKmh: 60, shiftStart: 480, shiftEnd: 1020 }];
  const m = tiny([stop('a', 0.09)], veh, { payMode: 'salaried' });
  assert.equal(K.idleCost(m, 0), 540);
  const r = K.evalRoute(m, 0, [1]);
  assert.ok(Math.abs(r.laborCost - 540) < 1e-9);          // short route, still a full day
});

test('overtime uses the 1.34x / 1.67x tiers', () => {
  const veh = [{ id: 'A', name: 'A', kind: 'van', capKg: 100, bulkyOk: true, costKm: 0, wageHr: 60, fixedCost: 0,
    speedKmh: 60, shiftStart: 480, shiftEnd: 540 }];
  // 3 h of service -> 1 h normal, 2 h at 1.34x, 0 h beyond... plus travel ~0
  const m = tiny([stop('a', 0.0000001, { service: 240 })], veh);
  const r = K.evalRoute(m, 0, [1]);
  const over = r.overtimeMin; // ~180 min
  const expected = (r.workMin) * 1 + 120 * 0.34 + (over - 120) * 0.67;
  assert.ok(Math.abs(r.laborCost - expected) < 1e-6, `${r.laborCost} vs ${expected}`);
});

test('CSV: parse, quotes, depot row and as-driven columns', () => {
  const csv = 'id,name,lat,lng,kg,type,bulky,tw_start,tw_end,service_min,driver,seq\n' +
    'DEPOT,"Main, yard",22.58,120.33,,DEPOT,,,,,,\n' +
    'a,"Shop ""A""",22.6,120.3,5,D,0,09:00,12:00,6,V1,2\n' +
    'b,Shop B,22.61,120.31,40,P,1,13:00,17:00,8,V1,1\n';
  const out = K.stopsFromCSV(csv);
  assert.equal(out.depot.name, 'Main, yard');
  assert.equal(out.stops.length, 2);
  assert.equal(out.stops[0].name, 'Shop "A"');
  assert.equal(out.stops[1].type, 'P');
  assert.equal(out.stops[1].bulky, true);
  assert.equal(out.stops[0].twStart, 540);
  assert.deepEqual(out.seqByDriver.V1, [2, 1]);            // ordered by seq
  const p = K.sampleProblem(1, 10);
  const round = K.stopsFromCSV(K.stopsToCSV(p));
  assert.equal(round.stops.length, 10);
  assert.equal(round.stops[3].kg, p.stops[3].kg);
});

test('CSV errors are readable', () => {
  assert.throws(() => K.stopsFromCSV('id,name\nx,y'), /lat/);
});

test('Google Maps links split long routes into legs', () => {
  const p = K.sampleProblem(1, 30);
  const m = K.buildModel(p);
  const route = Array.from({ length: 20 }, (_, i) => i + 1);
  const links = K.mapsLinks(m, route);
  assert.equal(links.length, 3);                           // 22 points -> legs of <=10 sharing endpoints
  for (const u of links) assert.ok(u.startsWith('https://www.google.com/maps/dir/?api=1'));
});

test('road distances: an asymmetric matrix (one-way streets) is used as given', () => {
  const p = K.sampleProblem(2, 6);
  const N = 7, D = new Float64Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) D[i * N + j] = 1 + i + 2 * j;
  const m = K.buildModel(p, D);
  assert.equal(m.roads, true);
  assert.equal(m.dist[1 * N + 2], D[1 * N + 2]);
  assert.equal(m.dist[2 * N + 1], D[2 * N + 1]);
  assert.notEqual(m.dist[1 * N + 2], m.dist[2 * N + 1]);
  const sol = K.optimize(m, { seed: 1, iterations: 100 });
  assert.equal(sol.unassigned.length, 0);
  const wrong = K.buildModel(p, new Float64Array(4));
  assert.equal(wrong.roads, false);              // wrong size: falls back to straight-line x road factor
});
