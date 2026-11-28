/*
 * Kestrel live fleet link: driver phones <-> dispatcher, through a public MQTT relay.
 * Every message is encrypted on the device with AES-GCM-256. The key lives only in the
 * link fragment (#...), which browsers never send to any server, so the relay sees ciphertext.
 * Needs: window.mqtt (MQTT.js browser bundle), WebCrypto, a normal https website.
 */
(function () {
  'use strict';
  const NS = 'kestrel1';
  // Public brokers with MQTT over secure WebSockets, tried in order. Best effort, no uptime guarantee.
  const BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081',
  ];
  const enc = new TextEncoder(), dec = new TextDecoder();

  function b64u(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  const safeId = (x) => String(x).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);

  function supported() {
    return !!(window.crypto && crypto.subtle && window.WebSocket && window.mqtt && window.isSecureContext);
  }

  async function newRoom() {
    const id = crypto.getRandomValues(new Uint8Array(12));
    const key = crypto.getRandomValues(new Uint8Array(32));
    return { room: b64u(id), key: b64u(key) };
  }

  async function importKey(k) {
    return crypto.subtle.importKey('raw', unb64u(k), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }
  async function seal(key, topic, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(topic) }, key, enc.encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length); out.set(iv, 0); out.set(ct, 12);
    return b64u(out);
  }
  async function open(key, topic, text) {
    const raw = unb64u(text);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: enc.encode(topic) }, key, raw.slice(12));
    return JSON.parse(dec.decode(pt));
  }

  /** Parse "#r=...&k=...&v=..." from a driver link. */
  function parseHash(hash) {
    const o = {};
    String(hash || '').replace(/^#/, '').split('&').forEach((kv) => {
      const i = kv.indexOf('='); if (i > 0) o[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
    return o;
  }
  function driverLink(base, room, key, vehicleId) {
    return base + '#r=' + encodeURIComponent(room) + '&k=' + encodeURIComponent(key) + '&v=' + encodeURIComponent(vehicleId);
  }

  /**
   * connect({room, key, onMessage(kind, vehicleId, data), onStatus(state, detail), brokers})
   * kind: 'pos' | 'stat' | 'run'. Returns {publish(kind, vehicleId, data, retain), subscribe(kind, vehicleId|'+'), close()}.
   */
  async function connect(opts) {
    if (!supported()) throw new Error('Live tracking needs a secure (https) website with WebSockets and WebCrypto.');
    const key = await importKey(opts.key);
    const room = safeId(opts.room);
    const base = NS + '/' + room + '/';
    const brokers = opts.brokers || BROKERS;
    const status = opts.onStatus || (() => {});
    let client = null, bi = 0, closed = false;
    const subs = new Set();
    const topicFor = (kind, vid) => base + kind + '/' + (vid === '+' ? '+' : safeId(vid));

    function start() {
      if (closed) return;
      const url = brokers[bi % brokers.length];
      status('connecting', url);
      const c = window.mqtt.connect(url, { clientId: 'k_' + Math.random().toString(16).slice(2, 12), clean: true, connectTimeout: 8000, reconnectPeriod: 0, keepalive: 30 });
      client = c;
      let ok = false;
      c.on('connect', () => {
        ok = true;
        status('online', url);
        subs.forEach((t) => c.subscribe(t, { qos: 0 }));
      });
      c.on('message', async (topic, payload) => {
        const rest = topic.slice(base.length).split('/');
        if (topic.indexOf(base) !== 0 || rest.length !== 2) return;
        try { const data = await open(key, topic, payload.toString()); opts.onMessage && opts.onMessage(rest[0], rest[1], data); }
        catch (e) { /* wrong key or tampered: ignore */ }
      });
      const retry = () => {
        if (closed || c !== client || c.__dead) return;
        c.__dead = true;
        try { c.end(true); } catch (e) { /* ignore */ }
        if (!ok) bi++;                          // that broker never answered: try the next one
        status('reconnecting', url);
        setTimeout(start, ok ? 2000 : 500);
      };
      c.on('close', retry);
      c.on('error', retry);
    }
    start();
    return {
      async publish(kind, vid, data, retain) {
        const t = topicFor(kind, vid);
        const body = await seal(key, t, data);
        if (client && client.connected) client.publish(t, body, { qos: 0, retain: !!retain });
        else throw new Error('offline');
      },
      subscribe(kind, vid) {
        const t = topicFor(kind, vid);
        subs.add(t);
        if (client && client.connected) client.subscribe(t, { qos: 0 });
      },
      get online() { return !!(client && client.connected); },
      close() { closed = true; try { client && client.end(true); } catch (e) { /* ignore */ } },
    };
  }

  window.KestrelLive = { supported, newRoom, connect, parseHash, driverLink, BROKERS, _seal: seal, _open: open, _importKey: importKey };
})();
