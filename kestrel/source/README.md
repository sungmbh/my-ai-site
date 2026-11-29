# Kestrel — source

3D dispatch for mixed scooter, van and truck fleets: replay a day, re-plan it cheaper, handle live call-ins,
give drivers a phone run sheet with live GPS, and turn dispatching into a game (Call-in Rush, XP, badges).

This folder is the editable source. `../` (the `kestrel/` folder of the website) is generated from it:

```bash
node build-site.js ..          # regenerate the website build next to this folder
node --test test/*.test.js     # 17 routing-engine tests
```

## Two builds, one codebase

| | claude.ai page (`index.html` here) | Website (`../index.html`) |
|---|---|---|
| 3D map, replay, Call-in Rush, XP, badges | yes | yes |
| Distances | straight line × road factor | real streets from OpenStreetMap (one-way streets respected) |
| Live driver GPS and stop check-ins | no (claude.ai pages can't read location or open live connections) | yes |

`index.html` here has no `<!doctype>`/`<head>` because the claude.ai Artifact host adds them; `build-site.js`
wraps it into a full document and switches on website mode (`window.KESTREL_HOSTED`).

## Files

| File | What it is |
|---|---|
| `solver.js` | Routing engine: time windows, mixed fleet, pickups + deliveries, depot reloads, Taiwan overtime tiers, live locking, optional road-distance matrix. |
| `worker.js` | Runs the search in a Web Worker so the 3D map stays smooth. |
| `roadsworker.js` | Street engine (Web Worker): loads OpenStreetMap roads via the Overpass API, caches them in IndexedDB, builds a directed graph, computes distance matrices (Dijkstra) and street paths (A*). |
| `scene3d.js` | Three.js r128 map: streets, demand hexes, depot, vehicles that drive the plan, live GPS markers, call-in beacons. 2D canvas fallback. |
| `app.js` | UI, game layer, live fleet panel, CSV import/export. |
| `live.js` | Encrypted live link: AES-256-GCM in the browser, MQTT over secure WebSockets to a free public relay. The key exists only in the private link fragment. |
| `driver.html` | Driver phone page: next stop, Navigate / Arrived / Done, on-time streak, location sharing. |
| `vendor/` | MQTT.js 5.14.1 and qrcode-generator 1.4.4 (MIT). See `vendor/THIRD_PARTY_LICENSES.txt`. |

## Live fleet, how it works

1. Dispatcher opens the website, Live tab, "Start live fleet". The browser creates a random room id and a 256-bit key.
2. Each driver gets a private link (copy or QR): `driver.html#r=<room>&k=<key>&v=<vehicle>`. Browsers never send the `#...` part to any server.
3. "Send today's plan to drivers" publishes each run sheet, encrypted, as a retained message.
4. Driver phones publish GPS (every 15 s or 25 m) and stop check-ins, encrypted. The dispatcher's map shows them live.

Limits: the public relays (broker.emqx.io, broker.hivemq.com, test.mosquitto.org) are free and best effort, with no uptime guarantee.
Anyone holding a driver link can read that fleet's data, so treat links like passwords. Phones pause GPS when the screen locks.

## Other limits

- No live traffic. Travel time = road distance ÷ each vehicle's average speed.
- The browser build handles up to 16 vehicles.
- Cost defaults are placeholders. Overtime uses Labor Standards Act Art. 24 / 32 minimums; confirm with payroll.

Street data © OpenStreetMap contributors (ODbL).
