/* Runs the Kestrel search off the main thread so the 3D map stays smooth. */
/* global Kestrel */
importScripts('solver.js');
const K = self.Kestrel;

function plain(sol) {
  return { routes: sol.routes, locked: sol.locked, pin: Array.from(sol.pin), unassigned: sol.unassigned, total: sol.total };
}
function toSol(m, s) {
  return K.attach(m, { routes: s.routes, locked: s.locked, pin: Int16Array.from(s.pin), unassigned: s.unassigned, rc: [], total: 0 });
}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'run') return;
  const m = K.buildModel(msg.problem, msg.roadKm || null);
  const init = toSol(m, msg.init);
  const search = K.createSearch(m, init, { seed: msg.seed, iterations: msg.iterations });
  const t0 = Date.now();
  let lastPost = t0, lastBest = t0;
  for (;;) {
    const r = search.step(10);
    const now = Date.now(), el = now - t0;
    if (r.done || el > msg.budgetMs) break;
    if (now - lastPost > 120) {
      const withBest = now - lastBest > 800;
      self.postMessage({ type: 'progress', id: msg.id, frac: Math.min(1, Math.max(r.iter / msg.iterations, el / msg.budgetMs)), best: withBest ? plain(search.best) : null });
      lastPost = now;
      if (withBest) lastBest = now;
    }
  }
  self.postMessage({ type: 'done', id: msg.id, iter: search.iter, ms: Date.now() - t0, best: plain(search.best) });
};
