/*
 * Kestrel 3D map. Three.js (r128) scene: demand hexes, depot, stops, route arcs,
 * low-poly scooters / vans / trucks that drive the plan, call-in beacons.
 * Falls back to a flat 2D canvas when WebGL or Three.js is missing.
 * Scene units are kilometres. Routes are drawn as arcs between stops: they are not streets.
 */
(function () {
  'use strict';
  const SAMPLES = 10;
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function webglOK() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) { return false; }
  }
  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function projector(m) {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let k = 0; k < m.N; k++) { a = Math.min(a, m.lat[k]); b = Math.max(b, m.lat[k]); c = Math.min(c, m.lng[k]); d = Math.max(d, m.lng[k]); }
    const lat0 = (a + b) / 2, lng0 = (c + d) / 2;
    const kx = 111.32 * Math.cos(lat0 * Math.PI / 180), ky = 110.57;
    return {
      lat0, lng0, kx, ky,
      x: (lng) => (lng - lng0) * kx,
      z: (lat) => -(lat - lat0) * ky,
      lat: (z) => lat0 - z / ky,
      lng: (x) => lng0 + x / kx,
      w: (d - c) * kx, h: (b - a) * ky,
    };
  }
  /**
   * Per-route geometry + timing shared by 3D and 2D renderers. With `pathFn(fromNode, toNode)` returning a
   * street polyline (Float64Array lat,lng,...) a leg follows real roads; otherwise it hops between stops in an arc.
   */
  function routeTrack(m, route, det, baseY, P, pathFn) {
    const nodes = [0].concat(route, [0]);
    const pts = nodes.map((k) => ({ x: P.x(m.lng[k]), z: P.z(m.lat[k]), y: k === 0 ? 0.42 : (baseY[k] || 0) + 0.2 }));
    const samples = [], legStart = [];
    let street = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      legStart.push(samples.length);
      const A = pts[i], B = pts[i + 1];
      const path = pathFn ? pathFn(nodes[i], nodes[i + 1]) : null;
      if (path && path.length >= 4) {
        street++;
        samples.push(A);
        for (let q = 0; q < path.length; q += 2) samples.push({ x: P.x(path[q + 1]), z: P.z(path[q]), y: 0.05 });
        continue;
      }
      const d = Math.hypot(B.x - A.x, B.z - A.z);
      const peak = Math.max(A.y, B.y) + 0.12 + 0.2 * Math.sqrt(d);
      const cy = 2 * peak - (A.y + B.y) / 2;
      for (let q = 0; q < SAMPLES; q++) {
        const t = q / SAMPLES, u = 1 - t;
        samples.push({ x: u * A.x + t * B.x, z: u * A.z + t * B.z, y: u * u * A.y + 2 * u * t * cy + t * t * B.y });
      }
    }
    samples.push(pts[pts.length - 1]);
    legStart.push(samples.length - 1);
    const L = [0];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1], b = samples[i];
      L.push(L[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
    }
    const sch = det.schedule, legs = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      if (i < sch.length) legs.push({ dep: sch[i].dep, arr: sch[i].arr, end: sch[i].end });
      else legs.push({ dep: sch.length ? sch[sch.length - 1].end : det.departDepot, arr: det.endT, end: det.endT });
    }
    return { nodes, samples, L, legs, legStart, street };
  }
  /** Where along the track (arc length) a vehicle is at time t. */
  function trackPos(tr, t) {
    const legs = tr.legs, L = tr.L, ls = tr.legStart;
    if (!legs.length || t < legs[0].dep) return { l: 0, state: 'parked' };
    for (let i = 0; i < legs.length; i++) {
      const g = legs[i], l0 = L[ls[i]], l1 = L[ls[i + 1]];
      if (t < g.dep) return { l: l0, state: 'stop' };
      if (t <= g.arr) {
        const f = g.arr > g.dep ? (t - g.dep) / (g.arr - g.dep) : 1;
        return { l: l0 + f * (l1 - l0), state: 'moving' };
      }
    }
    return { l: L[L.length - 1], state: 'parked' };
  }
  function sampleAtL(tr, l) {
    const L = tr.L;
    let lo = 0, hi = L.length - 1;
    if (l <= 0) lo = hi = 0;
    else if (l >= L[hi]) lo = hi;
    else { while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (L[mid] <= l) lo = mid; else hi = mid; } }
    const a = tr.samples[lo], b = tr.samples[hi];
    const f = hi > lo && L[hi] > L[lo] ? (l - L[lo]) / (L[hi] - L[lo]) : 0;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, l };
  }
  function hexBins(m, P, R) {
    const cells = new Map();
    for (let k = 1; k < m.N; k++) {
      const x = P.x(m.lng[k]), z = P.z(m.lat[k]);
      const qf = (2 / 3 * x) / R, rf = (-1 / 3 * x + Math.sqrt(3) / 3 * z) / R;
      let q = Math.round(qf), r = Math.round(rf), s = Math.round(-qf - rf);
      const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s + qf + rf);
      if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
      const key = q + ',' + r;
      let c = cells.get(key);
      if (!c) { c = { q, r, kg: 0, n: 0, nodes: [] }; cells.set(key, c); }
      c.kg += m.kg[k]; c.n++; c.nodes.push(k);
    }
    const list = Array.from(cells.values());
    const max = Math.max(1, ...list.map((c) => c.kg));
    const baseY = new Float64Array(m.N);
    list.forEach((c) => {
      c.x = R * 1.5 * c.q; c.z = R * Math.sqrt(3) * (c.r + c.q / 2);
      c.h = 0.04 + 0.42 * Math.sqrt(c.kg / max);
      c.heat = Math.sqrt(c.kg / max);
      c.nodes.forEach((k) => { baseY[k] = c.h; });
    });
    return { list, baseY };
  }

  // =====================================================================
  function create(container, cb) {
    if (window.THREE && webglOK()) {
      try { return create3D(container, cb); } catch (e) { console.warn('3D unavailable, using 2D', e); }
    }
    return create2D(container, cb);
  }

  // ================================================================ 3D
  function create3D(container, cb) {
    const THREE = window.THREE;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = 'gl';
    container.appendChild(renderer.domElement);
    const labelLayer = el('div', 'labels');
    container.appendChild(labelLayer);

    const scene = new THREE.Scene();
    const BG = new THREE.Color(0x07111c);
    scene.background = BG;
    scene.fog = new THREE.Fog(BG, 40, 100);
    const BASE_FOV = 36, TB = Math.tan(BASE_FOV * Math.PI / 360);
    const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.1, 400);
    scene.add(new THREE.HemisphereLight(0x9ec3ff, 0x08121c, 0.72));
    const sun = new THREE.DirectionalLight(0xffdfb0, 1.15);
    sun.position.set(-12, 24, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
    const rim = new THREE.DirectionalLight(0x4f9dff, 0.5);
    rim.position.set(16, 9, -14);
    scene.add(rim);

    const world = new THREE.Group(), routeG = new THREE.Group(), stopG = new THREE.Group(), vehG = new THREE.Group(), fxG = new THREE.Group();
    scene.add(world, routeG, stopG, vehG, fxG);

    const st = { P: null, m: null, baseY: null, stops: new Map(), routes: [], vehicles: [], sel: -1, t: null, lastT: null,
      beacon: null, preview: [], fx: [], tweens: [], labels: [], cam: { tx: 0, tz: 0, dist: 30, az: -0.55, pol: 0.98 },
      insets: { r: 0, b: 0, t: 0 }, w: 1, h: 1, view: '3d', depot: null, extent: 10, alive: true };

    // ------------------------------------------------------- shared assets
    const GEO = {
      stopD: new THREE.CylinderGeometry(0.055, 0.055, 0.2, 18).translate(0, 0.1, 0),
      stopP: new THREE.BoxGeometry(0.13, 0.13, 0.13).translate(0, 0.065, 0),
      ring: new THREE.TorusGeometry(0.11, 0.014, 8, 28).rotateX(Math.PI / 2),
      burst: new THREE.RingGeometry(0.09, 0.13, 32).rotateX(-Math.PI / 2),
      wheel: new THREE.CylinderGeometry(1, 1, 1, 14).rotateX(Math.PI / 2),
      box: new THREE.BoxGeometry(1, 1, 1),
      glowDisc: new THREE.RingGeometry(0.2, 0.3, 36).rotateX(-Math.PI / 2),
    };
    const MAT = {
      dark: new THREE.MeshStandardMaterial({ color: 0x10171f, roughness: 0.85 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x9fd3ff, roughness: 0.15, metalness: 0.6, emissive: 0x24557a, emissiveIntensity: 0.5 }),
      white: new THREE.MeshStandardMaterial({ color: 0xe8f0f7, roughness: 0.5 }),
      light: new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffd27a, emissiveIntensity: 1.2 }),
      skin: new THREE.MeshStandardMaterial({ color: 0xe0b894, roughness: 0.7 }),
      late: new THREE.MeshStandardMaterial({ color: 0xff5f57, emissive: 0xff3b30, emissiveIntensity: 0.9 }),
    };
    const C = (hex) => new THREE.Color(hex);

    function radialTexture(stops) {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      stops.forEach((s) => gr.addColorStop(s[0], s[1]));
      g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
    }
    const beamTex = (() => {
      const c = document.createElement('canvas'); c.width = 4; c.height = 128;
      const g = c.getContext('2d'), gr = g.createLinearGradient(0, 128, 0, 0);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
      return new THREE.CanvasTexture(c);
    })();

    function disposeGroup(g) {
      for (let i = g.children.length - 1; i >= 0; i--) {
        const o = g.children[i];
        o.traverse((n) => {
          if (n.userData && n.userData.ownGeo && n.geometry) n.geometry.dispose();
          if (n.userData && n.userData.ownMat && n.material) n.material.dispose();
        });
        g.remove(o);
      }
    }

    // ---------------------------------------------------------- labels
    function addLabel(html, cls, getPos, opts) {
      const e = el('div', 'lbl ' + (cls || ''), '<span>' + html + '</span>');
      labelLayer.appendChild(e);
      const L = { e, getPos, show: true, group: (opts && opts.group) || 'misc' };
      st.labels.push(L);
      return L;
    }
    function clearLabels(group) {
      st.labels = st.labels.filter((L) => { if (L.group === group) { L.e.remove(); return false; } return true; });
    }
    const V3 = new THREE.Vector3();
    function updateLabels() {
      for (const L of st.labels) {
        const p = L.show && L.getPos();
        if (!p) { L.e.style.display = 'none'; continue; }
        V3.set(p.x, p.y, p.z).project(camera);
        if (V3.z > 1 || Math.abs(V3.x) > 1.2 || Math.abs(V3.y) > 1.2) { L.e.style.display = 'none'; continue; }
        L.e.style.display = '';
        L.e.style.transform = 'translate(' + ((V3.x + 1) / 2 * st.w).toFixed(1) + 'px,' + ((1 - V3.y) / 2 * st.h).toFixed(1) + 'px)';
      }
    }

    // ---------------------------------------------------------- camera
    function applyCam() {
      const c = st.cam, sp = Math.sin(c.pol), cp = Math.cos(c.pol);
      camera.position.set(c.tx + c.dist * sp * Math.sin(c.az), c.dist * cp, c.tz + c.dist * sp * Math.cos(c.az));
      camera.lookAt(c.tx, 0, c.tz);
      scene.fog.near = c.dist * 1.3; scene.fog.far = c.dist * 3.4;
    }
    function tweenCam(to, ms) {
      const from = Object.assign({}, st.cam);
      if (reduced() || !ms) { Object.assign(st.cam, to); applyCam(); return; }
      let da = (to.az != null ? to.az : from.az) - from.az;
      while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      st.tweens = st.tweens.filter((x) => x.kind !== 'cam');
      st.tweens.push({ kind: 'cam', t0: performance.now(), ms, step: (f) => {
        const e = ease(f);
        for (const k of ['tx', 'tz', 'dist', 'pol']) if (to[k] != null) st.cam[k] = from[k] + (to[k] - from[k]) * e;
        st.cam.az = from.az + da * e;
        applyCam();
      } });
    }
    function fitView(animate) {
      const P = st.P; if (!P) return;
      const visW = Math.max(160, st.w - st.insets.r), visH = Math.max(160, st.h - st.insets.b - st.insets.t);
      const tv = TB * visH / st.h, th = TB * visW / st.h;   // half-angle tangents of the part of the screen the map can use
      const rx = P.w / 2 + 1.2, rz = P.h / 2 + 1.2;
      const tilt = st.view === '3d' ? 0.95 : 0.02;
      const dist = Math.max(rx / th, rz * (st.view === '3d' ? 0.82 : 1) / tv) * 1.02;
      const to = { tx: 0, tz: st.view === '3d' ? 0.9 : 0, dist: Math.min(90, Math.max(6, dist)), pol: tilt, az: st.view === '3d' ? -0.5 : 0 };
      tweenCam(to, animate ? 1600 : 0);
    }

    function resize() {
      const r = container.getBoundingClientRect();
      st.w = Math.max(1, r.width); st.h = Math.max(1, r.height);
      renderer.setSize(st.w, st.h, false);
      // Centre the projection in the part of the screen the UI leaves free (right panel, bottom sheet, top HUD)
      // by rendering a window of a larger virtual frame; widen the FOV so the pixel scale stays the same.
      const d = st.insets.b - st.insets.t;
      const fw = st.w + st.insets.r, fh = st.h + Math.abs(d);
      camera.fov = 2 * Math.atan(TB * fh / st.h) * 180 / Math.PI;
      camera.aspect = fw / fh;
      camera.setViewOffset(fw, fh, st.insets.r, Math.max(0, d), st.w, st.h);
      camera.updateProjectionMatrix();
    }
    const ro = new ResizeObserver(() => resize());
    ro.observe(container);

    // -------------------------------------------------------- controls
    const ptrs = new Map();
    let gesture = null, tapStart = null;
    const cvs = renderer.domElement;
    cvs.style.touchAction = 'none';
    cvs.addEventListener('contextmenu', (e) => e.preventDefault());
    cvs.addEventListener('pointerdown', (e) => {
      cvs.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey || e.ctrlKey || e.metaKey });
      st.tweens = st.tweens.filter((x) => x.kind !== 'cam');
      if (ptrs.size === 1) tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
      else tapStart = null;
      gesture = null;
    });
    cvs.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) { if (cb.onHover) cb.onHover(pick(e.clientX, e.clientY), e.clientX, e.clientY); return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (ptrs.size === 1) {
        if (tapStart && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) > 6) tapStart = null;
        const c = st.cam;
        if (p.button === 2 || p.shift) {
          c.az -= dx * 0.006; c.pol = Math.max(0.02, Math.min(1.2, c.pol - dy * 0.005));
        } else {
          const scale = 2 * c.dist * TB / st.h;
          const tiltK = 1 / Math.max(0.35, Math.cos(c.pol));
          const rx = Math.cos(c.az), rz = -Math.sin(c.az), fx = -Math.sin(c.az), fz = -Math.cos(c.az);
          c.tx -= rx * dx * scale; c.tz -= rz * dx * scale;
          c.tx += fx * dy * scale * tiltK; c.tz += fz * dy * scale * tiltK;
          const lim = st.extent;
          c.tx = Math.max(-lim, Math.min(lim, c.tx)); c.tz = Math.max(-lim, Math.min(lim, c.tz));
        }
        applyCam();
      } else if (ptrs.size === 2) {
        const [a, b] = Array.from(ptrs.values());
        const a2 = e.pointerId === Array.from(ptrs.keys())[0] ? { x: e.clientX, y: e.clientY } : a;
        const b2 = e.pointerId === Array.from(ptrs.keys())[1] ? { x: e.clientX, y: e.clientY } : b;
        const d1 = Math.hypot(b.x - a.x, b.y - a.y), d2 = Math.hypot(b2.x - a2.x, b2.y - a2.y);
        const ang1 = Math.atan2(b.y - a.y, b.x - a.x), ang2 = Math.atan2(b2.y - a2.y, b2.x - a2.x);
        const c = st.cam;
        if (d1 > 0 && d2 > 0) c.dist = Math.max(3, Math.min(90, c.dist * d1 / d2));
        let da = ang2 - ang1; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
        c.az += da;
        const my1 = (a.y + b.y) / 2, my2 = (a2.y + b2.y) / 2;
        c.pol = Math.max(0.02, Math.min(1.2, c.pol - (my2 - my1) * 0.004));
        applyCam();
      }
      p.x = e.clientX; p.y = e.clientY;
    });
    const end = (e) => {
      const had = ptrs.has(e.pointerId);
      ptrs.delete(e.pointerId);
      if (had && tapStart && ptrs.size === 0 && performance.now() - tapStart.t < 450) {
        const hit = pick(e.clientX, e.clientY);
        if (hit && hit.node && cb.onTapStop) cb.onTapStop(hit.node, e.clientX, e.clientY);
        else if (hit && hit.vehicle != null && cb.onTapVehicle) cb.onTapVehicle(hit.vehicle, e.clientX, e.clientY);
        else if (cb.onTapGround) { const g = groundAt(e.clientX, e.clientY); if (g) cb.onTapGround(g.lat, g.lng, e.clientX, e.clientY); }
      }
      tapStart = null;
    };
    cvs.addEventListener('pointerup', end);
    cvs.addEventListener('pointercancel', (e) => { ptrs.delete(e.pointerId); tapStart = null; });
    cvs.addEventListener('wheel', (e) => {
      e.preventDefault();
      st.tweens = st.tweens.filter((x) => x.kind !== 'cam');
      st.cam.dist = Math.max(3, Math.min(90, st.cam.dist * Math.exp(e.deltaY * 0.0012)));
      applyCam();
    }, { passive: false });

    const ray = new THREE.Raycaster(), NDC = new THREE.Vector2();
    function setRay(cx, cy) {
      const r = cvs.getBoundingClientRect();
      NDC.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(NDC, camera);
    }
    function pick(cx, cy) {
      setRay(cx, cy);
      const objs = [];
      st.stops.forEach((s) => objs.push(s.mesh, s.hit));
      st.vehicles.forEach((v) => objs.push(v.hit));
      const hits = ray.intersectObjects(objs, false);
      if (!hits.length) return null;
      const u = hits[0].object.userData;
      return u.node ? { node: u.node } : { vehicle: u.vehicle };
    }
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), GP = new THREE.Vector3();
    function groundAt(cx, cy) {
      if (!st.P) return null;
      setRay(cx, cy);
      if (!ray.ray.intersectPlane(groundPlane, GP)) return null;
      return { lat: st.P.lat(GP.z), lng: st.P.lng(GP.x) };
    }

    // ------------------------------------------------------- vehicles
    function vehicleModel(kind, hex) {
      const g = new THREE.Group();
      const body = new THREE.MeshStandardMaterial({ color: C(hex), roughness: 0.32, metalness: 0.3, emissive: C(hex), emissiveIntensity: 0.18 });
      const add = (geo, mat, sx, sy, sz, x, y, z, rz) => {
        const mm = new THREE.Mesh(geo, mat); mm.scale.set(sx, sy, sz); mm.position.set(x, y, z);
        if (rz) mm.rotation.z = rz; mm.castShadow = true; g.add(mm); return mm;
      };
      const wheel = (x, z, r, w) => add(GEO.wheel, MAT.dark, r, r, w, x, r, z);
      if (kind === 'scooter') {
        add(GEO.box, body, 0.26, 0.04, 0.08, 0, 0.075, 0);
        add(GEO.box, body, 0.035, 0.17, 0.05, 0.115, 0.15, 0, -0.3);
        add(GEO.box, MAT.dark, 0.025, 0.025, 0.15, 0.14, 0.235, 0);
        add(GEO.box, MAT.white, 0.13, 0.11, 0.12, -0.08, 0.16, 0);
        add(GEO.box, body, 0.135, 0.02, 0.125, -0.08, 0.22, 0);
        add(GEO.box, MAT.dark, 0.035, 0.11, 0.06, 0.02, 0.15, 0);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.034, 14, 10), body); head.position.set(0.03, 0.255, 0); head.castShadow = true; head.userData.ownGeo = true; g.add(head);
        add(GEO.box, MAT.light, 0.01, 0.025, 0.04, 0.135, 0.19, 0);
        wheel(0.105, 0, 0.042, 0.03); wheel(-0.1, 0, 0.042, 0.03);
        g.scale.setScalar(1.55);
      } else if (kind === 'truck') {
        add(GEO.box, MAT.white, 0.62, 0.3, 0.25, -0.1, 0.24, 0);
        add(GEO.box, body, 0.625, 0.05, 0.255, -0.1, 0.2, 0);
        add(GEO.box, body, 0.18, 0.22, 0.24, 0.31, 0.18, 0);
        add(GEO.box, MAT.glass, 0.01, 0.09, 0.2, 0.402, 0.23, 0);
        add(GEO.box, MAT.light, 0.01, 0.03, 0.04, 0.402, 0.1, 0.08); add(GEO.box, MAT.light, 0.01, 0.03, 0.04, 0.402, 0.1, -0.08);
        add(GEO.box, MAT.dark, 0.9, 0.04, 0.2, 0.0, 0.06, 0);
        [0.3, -0.18, -0.32].forEach((x) => { wheel(x, 0.12, 0.055, 0.04); wheel(x, -0.12, 0.055, 0.04); });
        g.scale.setScalar(1.3);
      } else {
        add(GEO.box, body, 0.42, 0.21, 0.21, -0.03, 0.155, 0);
        add(GEO.box, body, 0.12, 0.14, 0.2, 0.23, 0.12, 0);
        add(GEO.box, MAT.glass, 0.09, 0.07, 0.19, 0.2, 0.22, 0, -0.55);
        add(GEO.box, MAT.white, 0.3, 0.035, 0.215, -0.06, 0.17, 0);
        add(GEO.box, MAT.light, 0.01, 0.03, 0.04, 0.292, 0.11, 0.07); add(GEO.box, MAT.light, 0.01, 0.03, 0.04, 0.292, 0.11, -0.07);
        [0.17, -0.15].forEach((x) => { wheel(x, 0.1, 0.05, 0.035); wheel(x, -0.1, 0.05, 0.035); });
        g.scale.setScalar(1.4);
      }
      body.userData.ownMat = true;
      g.children[0].userData.ownMat = true;
      g.rotation.order = 'YZX';
      return { group: g, bodyMat: body };
    }

    // ----------------------------------------------------------- build
    function setGeo(m, zones) {
      disposeGroup(world); clearLabels('geo');
      const P = projector(m);
      st.P = P; st.m = m;
      st.extent = Math.max(P.w, P.h) / 2 + 4;
      const size = Math.ceil(Math.max(P.w, P.h) + 24);

      const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x0b1825, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.userData.ownGeo = ground.userData.ownMat = true;
      world.add(ground);
      const grid = new THREE.GridHelper(size, size, 0x1f3b52, 0x14283a);
      grid.material.transparent = true; grid.material.opacity = 0.55; grid.position.y = 0.002; grid.userData.ownGeo = grid.userData.ownMat = true;
      world.add(grid);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(size * 1.1, size * 1.1), new THREE.MeshBasicMaterial({
        map: radialTexture([[0, 'rgba(70,150,255,0.30)'], [0.45, 'rgba(40,110,200,0.10)'], [1, 'rgba(0,0,0,0)']]),
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.rotation.x = -Math.PI / 2; glow.position.y = 0.004; glow.userData.ownGeo = glow.userData.ownMat = true;
      world.add(glow);

      // demand hexes: height = parcel weight in that 0.55 km cell
      const R = 0.55;
      const hb = hexBins(m, P, R);
      st.baseY = hb.baseY;
      const hexGeo = new THREE.CylinderGeometry(R * 0.9, R * 0.9, 1, 6).rotateY(Math.PI / 6).translate(0, 0.5, 0);
      const hexMat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2, transparent: true, opacity: 0.9, emissive: 0x0a2236, emissiveIntensity: 0.6 });
      const inst = new THREE.InstancedMesh(hexGeo, hexMat, hb.list.length);
      const M4 = new THREE.Matrix4(), col = new THREE.Color(), lo = C(0x15314a), hi = C(0x2f7fae);
      hb.list.forEach((c, i) => {
        M4.makeScale(1, c.h, 1); M4.setPosition(c.x, 0, c.z);
        inst.setMatrixAt(i, M4);
        inst.setColorAt(i, col.copy(lo).lerp(hi, c.heat));
      });
      inst.castShadow = true; inst.receiveShadow = true; inst.userData.ownGeo = inst.userData.ownMat = true;
      world.add(inst);
      const edgeGeo = new THREE.EdgesGeometry(new THREE.CylinderGeometry(R * 0.9, R * 0.9, 0.001, 6).rotateY(Math.PI / 6));
      const edges = hb.list.map((c) => {
        const e = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: 0x5fb4ff, transparent: true, opacity: 0.18 + 0.4 * c.heat }));
        e.position.set(c.x, c.h + 0.002, c.z); e.userData.ownMat = true; world.add(e);
        return e;
      });
      st.hex = { list: hb.list, inst, edges, base: Float64Array.from(hb.baseY), flat: false };
      st.roads = null;

      // depot + parking lot
      const dx = P.x(m.lng[0]), dz = P.z(m.lat[0]);
      const dep = new THREE.Group(); dep.position.set(dx, 0, dz);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.03, 2.3), new THREE.MeshStandardMaterial({ color: 0x15222f, roughness: 0.9 }));
      pad.position.set(0.25, 0.015, 0.55); pad.receiveShadow = true; pad.userData.ownGeo = pad.userData.ownMat = true; dep.add(pad);
      const hall = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.46, 0.8), new THREE.MeshStandardMaterial({ color: 0x2b4258, roughness: 0.6, metalness: 0.2 }));
      hall.position.set(0, 0.23, -0.25); hall.castShadow = hall.receiveShadow = true; hall.userData.ownGeo = hall.userData.ownMat = true; dep.add(hall);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.33, 0.05, 0.88), new THREE.MeshStandardMaterial({ color: 0x47657f, roughness: 0.4, metalness: 0.4 }));
      roof.position.set(0, 0.485, -0.25); roof.castShadow = true; roof.userData.ownGeo = roof.userData.ownMat = true; dep.add(roof);
      for (let i = 0; i < 3; i++) {
        const door = new THREE.Mesh(GEO.box, MAT.light); door.scale.set(0.26, 0.2, 0.01); door.position.set(-0.4 + i * 0.4, 0.12, 0.152); dep.add(door);
      }
      const mast = new THREE.Mesh(GEO.box, MAT.dark); mast.scale.set(0.03, 0.5, 0.03); mast.position.set(0.5, 0.75, -0.45); dep.add(mast);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffc247 }));
      bulb.position.set(0.5, 1.02, -0.45); bulb.userData.ownGeo = bulb.userData.ownMat = true; dep.add(bulb);
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: radialTexture([[0, 'rgba(255,194,71,0.9)'], [1, 'rgba(255,194,71,0)']]), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      halo.position.copy(bulb.position); halo.userData.ownGeo = halo.userData.ownMat = true; dep.add(halo);
      for (let i = 0; i < 9; i++) {
        const line = new THREE.Mesh(GEO.box, MAT.white); line.scale.set(0.012, 0.004, 0.36); line.position.set(-0.95 + i * 0.3, 0.033, 1.02); dep.add(line);
        const line2 = line.clone(); line2.position.z = 0.48; dep.add(line2);
      }
      world.add(dep);
      st.depot = { group: dep, halo, bulb, x: dx, z: dz };
      addLabel('<b>Depot</b> 倉庫', 'depot', () => ({ x: dx, y: 1.25, z: dz - 0.45 }), { group: 'geo' });
      (zones || []).forEach((zn) => addLabel(zn.en + ' <span>' + zn.zh + '</span>', 'zone', () => ({ x: P.x(zn.lng), y: 0.05, z: P.z(zn.lat) }), { group: 'geo' }));

      const half = st.extent + 2;
      Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 90 });
      sun.shadow.camera.updateProjectionMatrix();
      resize();
      if (!st.intro) {
        st.intro = true;
        fitView(false);
        const target = Object.assign({}, st.cam);
        Object.assign(st.cam, { tx: target.tx, tz: target.tz, dist: target.dist * 1.7, pol: 0.05, az: target.az - 0.9 });
        applyCam();
        tweenCam(target, 2200);
      } else fitView(false);
    }

    function lotSlot(i) {
      const d = st.depot;
      return { x: d.x - 0.95 + (i % 9) * 0.3 + 0.15, z: d.z + (i < 9 ? 0.75 : 1.3) };
    }

    function setPlan(m, sol, det, colors, kinds, opts) {
      opts = opts || {};
      disposeGroup(routeG); disposeGroup(stopG); disposeGroup(vehG); clearLabels('veh');
      st.m = m; st.routes = []; st.vehicles = []; st.stops = new Map();
      const P = st.P;
      // stops
      const assign = new Map();
      det.forEach((d, v) => d.schedule.forEach((e) => { if (e.node) assign.set(e.node, { v, e }); }));
      const baseY = st.baseY;
      for (let k = 1; k < m.N; k++) {
        const a = assign.get(k);
        const hex = a ? colors[a.v] : '#5b6b7b';
        const mat = new THREE.MeshStandardMaterial({ color: C(hex), emissive: C(hex), emissiveIntensity: a ? 0.55 : 0.1, roughness: 0.35, metalness: 0.1, transparent: true, opacity: 1 });
        const mesh = new THREE.Mesh(m.isP[k] ? GEO.stopP : GEO.stopD, mat);
        const y = baseY[k] !== undefined && k < baseY.length ? baseY[k] : 0;
        mesh.position.set(P.x(m.lng[k]), y, P.z(m.lat[k]));
        const s = m.bulky[k] ? 1.5 : 1;
        mesh.scale.setScalar(s);
        mesh.castShadow = true;
        mesh.userData = { node: k, ownMat: true };
        const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 8).translate(0, 0.2, 0), new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.copy(mesh.position); hit.userData = { node: k, ownGeo: true, ownMat: true };
        stopG.add(mesh, hit);
        let ring = null;
        if (a && a.e.start > m.twE[k] + 1e-9) {
          ring = new THREE.Mesh(GEO.ring, MAT.late); ring.position.set(mesh.position.x, y + 0.03, mesh.position.z); ring.scale.setScalar(s);
          stopG.add(ring);
        }
        st.stops.set(k, { mesh, hit, mat, ring, a, hex, s, done: false, y });
      }
      // routes + vehicles
      m.vehicles.forEach((veh, v) => {
        const hex = colors[v];
        const route = sol.routes[v];
        const vm = vehicleModel(kinds[v], hex);
        const slot = lotSlot(v);
        vm.group.position.set(slot.x, 0.033, slot.z);
        vm.group.rotation.y = Math.PI / 2;
        vehG.add(vm.group);
        const hit = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
        hit.userData = { vehicle: v, ownGeo: true, ownMat: true };
        vm.group.add(hit);
        const disc = new THREE.Mesh(GEO.glowDisc, new THREE.MeshBasicMaterial({ color: C(hex), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
        disc.userData.ownMat = true; disc.position.y = 0.01; disc.scale.setScalar(1 / vm.group.scale.x);
        vm.group.add(disc);
        const V = { v, group: vm.group, hit, used: route.length > 0, slot, track: null, state: 'parked', label: null };
        V.label = addLabel(opts.codes ? opts.codes[v] : String(v + 1), 'veh', () => (V.state === 'moving' || V.state === 'stop' || V.state === 'live' ? { x: V.group.position.x, y: V.group.position.y + 0.62, z: V.group.position.z } : null), { group: 'veh' });
        V.label.e.style.setProperty('--c', hex);
        st.vehicles.push(V);
        if (!route.length) { st.routes.push(null); return; }
        const tr = routeTrack(m, route, det[v], baseY, P, opts.paths || null);
        const curve = new THREE.CatmullRomCurve3(tr.samples.map((p) => new THREE.Vector3(p.x, p.y, p.z)), false, 'centripetal');
        const onStreets = tr.street > 0, radial = onStreets ? 4 : 6;
        const segs = Math.min(onStreets ? 3200 : 1400, Math.max(60, tr.samples.length * (onStreets ? 2 : 3)));
        const geo = new THREE.TubeGeometry(curve, segs, onStreets ? 0.02 : 0.026, radial, false);
        const mat = new THREE.MeshBasicMaterial({ color: C(hex), transparent: true, opacity: 0.95 });
        const tube = new THREE.Mesh(geo, mat); tube.userData = { ownGeo: true, ownMat: true };
        const gmat = new THREE.MeshBasicMaterial({ color: C(hex), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false });
        const glow = new THREE.Mesh(new THREE.TubeGeometry(curve, segs, onStreets ? 0.055 : 0.08, onStreets ? 4 : 8, false), gmat); glow.userData = { ownGeo: true, ownMat: true };
        const pgeo = geo.clone();
        const pmat = new THREE.MeshBasicMaterial({ color: C(hex).lerp(C(0xffffff), 0.25), transparent: true, opacity: 1 });
        const prog = new THREE.Mesh(pgeo, pmat); prog.userData = { ownGeo: true, ownMat: true }; prog.visible = false;
        routeG.add(glow, tube, prog);
        V.track = tr;
        st.routes.push({ v, tube, glow, prog, mat, gmat, pmat, segs, tr, total: tr.L[tr.L.length - 1], radial, fade: opts.fade ? 0 : 1 });
      });
      if (opts.fade && !reduced()) {
        st.tweens.push({ kind: 'fade', t0: performance.now(), ms: 900, step: (f) => { st.routes.forEach((r) => { if (r) r.fade = ease(f); }); applyStyles(); } });
      }
      st.lastT = null;
      applyStyles();
      setTime(st.t, true);
    }

    function applyStyles() {
      const sel = st.sel, timed = st.t != null;
      st.routes.forEach((r) => {
        if (!r) return;
        const dim = sel >= 0 && sel !== r.v;
        r.mat.opacity = (dim ? 0.12 : timed ? 0.3 : 0.95) * r.fade;
        r.gmat.opacity = (dim ? 0.02 : timed ? 0.06 : 0.16) * r.fade;
        r.pmat.opacity = (dim ? 0.15 : 1) * r.fade;
      });
      st.stops.forEach((s) => {
        const dim = sel >= 0 && (!s.a || s.a.v !== sel);
        s.mat.opacity = dim ? 0.15 : s.done ? 0.5 : 1;
        if (s.done) { s.mat.color.set(0xdfe9f2); s.mat.emissive.set(0x2a3d50); s.mat.emissiveIntensity = 0.3; }
        else { s.mat.color.set(s.hex); s.mat.emissive.set(s.hex); s.mat.emissiveIntensity = s.a ? 0.55 : 0.1; }
        if (s.ring) s.ring.visible = !dim;
      });
    }

    const DIR = new THREE.Vector3();
    function setTime(t, silent) {
      const prev = st.lastT;
      st.t = t;
      st.vehicles.forEach((V) => {
        const r = st.routes[V.v];
        const gps = st.live && st.live[V.v];
        if (gps) {
          V.state = 'live';
          V.group.position.set(st.P.x(gps.lng), 0.04, st.P.z(gps.lat));
          if (gps.hdg != null) V.group.rotation.set(0, Math.PI / 2 - gps.hdg * Math.PI / 180, 0);
          if (r) r.prog.visible = false;
          return;
        }
        if (!r || t == null) {
          V.state = 'parked';
          V.group.position.set(V.slot.x, 0.033, V.slot.z); V.group.rotation.set(0, Math.PI / 2, 0);
          if (r) r.prog.visible = false;
          return;
        }
        const p = trackPos(r.tr, t);
        V.state = p.state;
        if (p.state === 'parked') {
          V.group.position.set(V.slot.x, 0.033, V.slot.z); V.group.rotation.set(0, Math.PI / 2, 0);
        } else {
          const a = sampleAtL(r.tr, p.l), b = sampleAtL(r.tr, Math.min(r.total, p.l + 0.06));
          V.group.position.set(a.x, a.y - 0.02, a.z);
          DIR.set(b.x - a.x, b.y - a.y, b.z - a.z);
          if (DIR.lengthSq() > 1e-8) {
            const yaw = Math.atan2(-DIR.z, DIR.x), pitch = Math.atan2(DIR.y, Math.hypot(DIR.x, DIR.z));
            V.group.rotation.set(0, yaw, p.state === 'moving' ? Math.max(-0.6, Math.min(0.6, pitch * 0.8)) : 0);
          }
        }
        const frac = p.state === 'parked' ? (t < r.tr.legs[0].dep ? 0 : 1) : p.l / r.total;
        r.prog.visible = true;
        r.prog.geometry.setDrawRange(0, Math.max(0, Math.floor(frac * r.segs)) * r.radial * 6);
      });
      st.stops.forEach((s, k) => {
        const done = (t != null && s.a && s.a.e.end <= t) || (st.doneSet && st.doneSet.has(k));
        if (done && !s.done && !silent && ((prev != null && t > prev && s.a && s.a.e.end > prev) || (st.doneSet && st.doneSet.has(k)))) burst(s);
        s.done = !!done;
      });
      st.lastT = t;
      applyStyles();
    }

    function burst(s) {
      if (reduced()) return;
      const m = new THREE.Mesh(GEO.burst, new THREE.MeshBasicMaterial({ color: C(s.hex), transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.set(s.mesh.position.x, s.y + 0.02, s.mesh.position.z); m.userData.ownMat = true;
      fxG.add(m);
      const t0 = performance.now();
      st.fx.push((now) => {
        const f = (now - t0) / 750;
        if (f >= 1) { fxG.remove(m); m.material.dispose(); s.mesh.scale.setScalar(s.s); return false; }
        m.scale.setScalar(1 + f * 4); m.material.opacity = 0.9 * (1 - f);
        s.mesh.scale.setScalar(s.s * (1 + 0.45 * Math.sin(Math.min(1, f * 2) * Math.PI)));
        return true;
      });
    }

    function setSelected(v) { st.sel = v; applyStyles(); }

    /** Street network: segs = Float32Array [lat,lng,lat,lng,...], cls = Uint8Array road class (0 motorway .. 5 residential). */
    function setRoads(segs, cls) {
      if (st.roads) { st.roads.forEach((o) => { world.remove(o); o.geometry.dispose(); o.material.dispose(); }); st.roads = null; }
      if (!segs || !st.P) return;
      const P = st.P, groups = [[], []];
      for (let i = 0, k = 0; i < segs.length; i += 4, k++) {
        const g = groups[cls[k] <= 3 ? 0 : 1];
        g.push(P.x(segs[i + 1]), 0.012, P.z(segs[i]), P.x(segs[i + 3]), 0.012, P.z(segs[i + 2]));
      }
      st.roads = groups.map((arr, gi) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
        const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: gi === 0 ? 0x8fd0ff : 0x3e6f93, transparent: true, opacity: gi === 0 ? 0.8 : 0.5, depthWrite: false }));
        line.renderOrder = 1; line.userData.ownGeo = line.userData.ownMat = true;
        world.add(line);
        return line;
      });
      setStreetMode(true);
    }
    /** Flatten the demand hexes so streets and street-level routes stay visible. */
    function setStreetMode(on) {
      if (!st.hex || st.hex.flat === on) return;
      st.hex.flat = on;
      const k = on ? 0.18 : 1, M4 = new THREE.Matrix4();
      st.hex.list.forEach((c, i) => {
        M4.makeScale(1, c.h * k, 1); M4.setPosition(c.x, 0, c.z);
        st.hex.inst.setMatrixAt(i, M4);
        if (st.hex.edges[i]) st.hex.edges[i].position.y = c.h * k + 0.002;
      });
      st.hex.inst.instanceMatrix.needsUpdate = true;
      st.hex.inst.material.opacity = on ? 0.55 : 0.9;
      for (let n = 0; n < st.baseY.length; n++) st.baseY[n] = (st.hex.base[n] || 0) * k;
    }
    /** Live GPS: {vehicleIndex: {lat, lng, hdg}} or null. Vehicles with a fix are drawn where they really are. */
    function setLive(map) {
      st.live = map && Object.keys(map).length ? map : null;
      st.vehicles.forEach((V) => {
        if (!V.liveRing) {
          const ring = new THREE.Mesh(GEO.burst, new THREE.MeshBasicMaterial({ color: 0x5ad17a, transparent: true, opacity: 0.8, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
          ring.userData.ownMat = true; ring.position.y = 0.02; ring.scale.setScalar(2.4 / V.group.scale.x);
          V.group.add(ring); V.liveRing = ring;
        }
        V.liveRing.visible = !!(st.live && st.live[V.v]);
        V.label.e.classList.toggle('live', !!(st.live && st.live[V.v]));
      });
      setTime(st.t, true);
    }
    /** Stops a driver has confirmed as done (node indices). */
    function setDone(set) { st.doneSet = set && set.size ? set : null; setTime(st.t, false); }

    // --------------------------------------------------- call-in beacon
    function setBeacon(b) {
      if (st.beacon) { fxG.remove(st.beacon.group); st.beacon.dispose(); clearLabels('beacon'); st.beacon = null; }
      if (!b) return;
      const P = st.P, x = P.x(b.lng), z = P.z(b.lat);
      const g = new THREE.Group(); g.position.set(x, 0, z);
      const gold = 0xffc247;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 3, 16, 1, true).translate(0, 1.5, 0),
        new THREE.MeshBasicMaterial({ color: gold, map: beamTex, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      const pin = new THREE.Mesh(new THREE.OctahedronGeometry(0.13), new THREE.MeshStandardMaterial({ color: gold, emissive: gold, emissiveIntensity: 0.9, metalness: 0.4, roughness: 0.3 }));
      pin.position.y = 0.55; pin.castShadow = true;
      const rings = [0, 1, 2].map(() => {
        const r = new THREE.Mesh(GEO.burst, new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
        r.position.y = 0.02; g.add(r); return r;
      });
      g.add(beam, pin);
      fxG.add(g);
      const t0 = performance.now();
      st.beacon = { group: g, pin, beam, rings, t0, x, z,
        dispose: () => { beam.geometry.dispose(); beam.material.dispose(); pin.geometry.dispose(); pin.material.dispose(); rings.forEach((r) => r.material.dispose()); } };
      addLabel(b.label || 'Call-in', 'beacon', () => ({ x, y: 1.05, z }), { group: 'beacon' });
    }

    function setPreview(list) {
      st.preview.forEach((p) => { fxG.remove(p); p.geometry.dispose(); p.material.dispose(); });
      st.preview = [];
      (list || []).forEach((pv) => {
        const P = st.P;
        const pts = pv.points.map((q) => ({ x: P.x(q.lng), z: P.z(q.lat), y: (q.node && st.baseY[q.node] ? st.baseY[q.node] : 0) + 0.2 }));
        const v3 = [];
        for (let i = 0; i < pts.length - 1; i++) {
          const A = pts[i], B = pts[i + 1], d = Math.hypot(B.x - A.x, B.z - A.z);
          const peak = Math.max(A.y, B.y) + 0.25 + 0.25 * Math.sqrt(d), cy = 2 * peak - (A.y + B.y) / 2;
          for (let s = 0; s <= 12; s++) {
            const t = s / 12, u = 1 - t;
            v3.push(new THREE.Vector3(u * A.x + t * B.x, u * u * A.y + 2 * u * t * cy + t * t * B.y, u * A.z + t * B.z));
          }
        }
        const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v3, false, 'centripetal'), 120, pv.width || 0.035, 6, false),
          new THREE.MeshBasicMaterial({ color: C(pv.color), transparent: true, opacity: pv.opacity || 1, depthWrite: false }));
        fxG.add(tube); st.preview.push(tube);
      });
    }

    function flyTo(lat, lng, dist) {
      const P = st.P; if (!P) return;
      tweenCam({ tx: P.x(lng), tz: P.z(lat), dist: dist || Math.min(st.cam.dist, 12) }, 1100);
    }
    function focusVehicle(v) {
      const V = st.vehicles[v]; if (!V) return;
      const p = V.group.position;
      tweenCam({ tx: p.x, tz: p.z + 0.6, dist: 9, pol: 0.92 }, 1200);
    }
    function setView(mode) {
      st.view = mode;
      const c = st.cam;
      if (mode === '2d') tweenCam({ pol: 0.02, az: 0, dist: c.dist * 1.05 }, 900);
      else tweenCam({ pol: 0.95, az: -0.5 }, 900);
    }
    function setInsets(r, b, t) { st.insets = { r: r || 0, b: b || 0, t: t || 0 }; resize(); }

    // ------------------------------------------------------------ loop
    let lastFrame = performance.now();
    function frame(now) {
      if (!st.alive) return;
      requestAnimationFrame(frame);
      if (document.hidden) return;
      const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
      st.tweens = st.tweens.filter((tw) => { const f = Math.min(1, (now - tw.t0) / tw.ms); tw.step(f); return f < 1; });
      st.fx = st.fx.filter((fn) => fn(now));
      if (st.depot && !reduced()) {
        const k = 0.75 + 0.25 * Math.sin(now / 420);
        st.depot.halo.scale.setScalar(k * 1.3);
      }
      if (st.beacon) {
        const b = st.beacon, f = (now - b.t0) / 1000;
        b.pin.rotation.y += dt * 2.2;
        b.pin.position.y = 0.55 + (reduced() ? 0 : Math.sin(f * 3) * 0.06);
        b.rings.forEach((r, i) => {
          const ph = ((f * 0.8 + i / 3) % 1);
          r.scale.setScalar(1 + ph * 6); r.material.opacity = 0.8 * (1 - ph);
        });
        b.beam.material.opacity = 0.45 + 0.15 * Math.sin(f * 4);
      }
      st.vehicles.forEach((V) => {
        if (V.state === 'moving' && !reduced()) V.group.children.forEach((c) => { if (c.geometry === GEO.wheel) c.rotation.z -= dt * 12; });
      });
      updateLabels();
      renderer.render(scene, camera);
    }
    resize(); applyCam();
    requestAnimationFrame(frame);

    return { mode: '3d', setGeo, setPlan, setTime, setSelected, setBeacon, setPreview, flyTo, focusVehicle, setView, setInsets,
      setRoads, setLive, setDone,
      fit: () => fitView(true), pick, groundAt, get view() { return st.view; } };
  }

  // ================================================================ 2D fallback
  function create2D(container, cb) {
    const cvs = el('canvas', 'gl');
    container.appendChild(cvs);
    const note = el('div', 'fallback-note', '2D view: this device or browser has no WebGL');
    container.appendChild(note);
    const g = cvs.getContext('2d');
    const st = { P: null, m: null, plan: null, sel: -1, t: null, beacon: null, preview: [], w: 1, h: 1, insets: { r: 0, b: 0 }, zones: null };
    let tf = null;
    function resize() {
      const r = container.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
      st.w = r.width; st.h = r.height; cvs.width = r.width * dpr; cvs.height = r.height * dpr;
      cvs.style.width = r.width + 'px'; cvs.style.height = r.height + 'px';
      g.setTransform(dpr, 0, 0, dpr, 0, 0); layout(); draw();
    }
    function layout() {
      if (!st.P) return;
      const vw = st.w - st.insets.r - 40, vh = st.h - st.insets.b - 120;
      const s = Math.min(vw / Math.max(1, st.P.w), vh / Math.max(1, st.P.h));
      tf = { s, cx: (st.w - st.insets.r) / 2, cy: 70 + (st.h - st.insets.b - 70) / 2 };
    }
    const X = (x) => tf.cx + x * tf.s, Y = (z) => tf.cy + z * tf.s;
    function draw() {
      g.fillStyle = '#07111c'; g.fillRect(0, 0, st.w, st.h);
      if (!st.P || !st.m || !tf) return;
      const m = st.m, P = st.P;
      if (st.plan) {
        st.plan.sol.routes.forEach((r, v) => {
          if (!r.length) return;
          g.globalAlpha = st.sel >= 0 && st.sel !== v ? 0.15 : 0.9;
          g.strokeStyle = st.plan.colors[v]; g.lineWidth = 2; g.beginPath();
          [0].concat(r, [0]).forEach((k, i) => { const x = X(P.x(m.lng[k])), y = Y(P.z(m.lat[k])); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
          g.stroke();
        });
        g.globalAlpha = 1;
        for (let k = 1; k < m.N; k++) {
          const a = st.plan.assign.get(k);
          const done = st.t != null && a && a.e.end <= st.t;
          g.fillStyle = done ? '#dfe9f2' : a ? st.plan.colors[a.v] : '#5b6b7b';
          g.globalAlpha = st.sel >= 0 && (!a || a.v !== st.sel) ? 0.2 : 1;
          const x = X(P.x(m.lng[k])), y = Y(P.z(m.lat[k])), r = m.bulky[k] ? 5 : 3.5;
          if (m.isP[k]) g.fillRect(x - r, y - r, r * 2, r * 2); else { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
        }
        g.globalAlpha = 1;
        if (st.t != null) st.plan.tracks.forEach((tr, v) => {
          if (!tr) return;
          const p = trackPos(tr, st.t); if (p.state === 'parked') return;
          const a = sampleAtL(tr, p.l);
          g.fillStyle = st.plan.colors[v]; g.strokeStyle = '#07111c'; g.lineWidth = 2;
          g.beginPath(); g.arc(X(a.x), Y(a.z), 8, 0, 7); g.fill(); g.stroke();
        });
      }
      g.fillStyle = '#ffc247'; const dx = X(P.x(m.lng[0])), dy = Y(P.z(m.lat[0])); g.fillRect(dx - 7, dy - 7, 14, 14);
      if (st.beacon) { g.strokeStyle = '#ffc247'; g.lineWidth = 3; g.beginPath(); g.arc(X(P.x(st.beacon.lng)), Y(P.z(st.beacon.lat)), 10, 0, 7); g.stroke(); }
    }
    let down = null;
    cvs.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    cvs.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || !tf) { down = null; return; }
      down = null;
      const r = cvs.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, m = st.m, P = st.P;
      let best = -1, bd = 16;
      for (let k = 1; k < m.N; k++) { const d = Math.hypot(X(P.x(m.lng[k])) - px, Y(P.z(m.lat[k])) - py); if (d < bd) { bd = d; best = k; } }
      if (best > 0 && cb.onTapStop) cb.onTapStop(best, e.clientX, e.clientY);
      else if (cb.onTapGround) cb.onTapGround(P.lat((py - tf.cy) / tf.s), P.lng((px - tf.cx) / tf.s), e.clientX, e.clientY);
    });
    new ResizeObserver(resize).observe(container);
    return {
      mode: '2d',
      setGeo(m, zones) { st.P = projector(m); st.m = m; st.zones = zones; st.baseY = new Float64Array(m.N); layout(); draw(); },
      setPlan(m, sol, det, colors) {
        st.m = m;
        const assign = new Map(); det.forEach((d, v) => d.schedule.forEach((e) => { if (e.node) assign.set(e.node, { v, e }); }));
        const baseY = new Float64Array(m.N);
        st.plan = { sol, colors, assign, tracks: sol.routes.map((r, v) => (r.length ? routeTrack(m, r, det[v], baseY, st.P) : null)) };
        draw();
      },
      setTime(t) { st.t = t; draw(); },
      setSelected(v) { st.sel = v; draw(); },
      setRoads() {}, setLive() {}, setDone() {},
      setBeacon(b) { st.beacon = b; draw(); },
      setPreview() {},
      flyTo() {}, focusVehicle() {}, setView() {},
      setInsets(r, b) { st.insets = { r: r || 0, b: b || 0 }; layout(); draw(); },
      fit() { layout(); draw(); },
      get view() { return '2d'; },
    };
  }

  window.KestrelScene = { create, routeTrack, trackPos, sampleAtL };
})();
