"""Compares data/ces-2027.json with the live CES speaker pages and event host pages.
Usage: python3 research/recheck.py   (prints every difference, changes nothing)"""
import concurrent.futures as cf, datetime as dt, html, json, pathlib, re, subprocess, zoneinfo
DB = json.loads((pathlib.Path(__file__).parent.parent / 'data/ces-2027.json').read_text())
LA = zoneinfo.ZoneInfo('America/Los_Angeles')
def get(u):
    for _ in range(3):
        r = subprocess.run(['curl', '-sL', '-m', '25', '-A', 'Mozilla/5.0', '-w', '\n%{http_code}', u], capture_output=True, text=True, errors='ignore').stdout
        if r.endswith('200'): break
    return r[-3:], r[:-4]
def norm(s): return re.sub(r'[^a-z0-9:]', '', html.unescape(s).lower().replace('’', "'"))
def text(h): return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<(script|style|svg)\b.*?</\1>|<[^>]+>', ' ', h, flags=re.S)))
bad = []; n = 0
def say(*a): bad.append(' '.join(map(str, a)))
DAY = lambda d: dt.date(2027, 1, int(d.split()[1]))
def person(p):
    code, h = get(p['source']); t = text(h[h.find('<main'):]); out = []
    who = f"{p['firstName']} {p['lastName']}"
    if code != '200': return [f'{who}: page answered {code}']
    if norm(p['lastName']) not in norm(t): out.append(f'{who}: name not on page')
    if p['evidence'] != 'program': return out
    found = re.findall(r'(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), January (\d+) (\d+:\d\d [AP]M) ?- ?(\d+:\d\d [AP]M)', t)
    live = {(f'Jan {d}', f'{a} - {b}') for _, d, a, b in found}
    for w, d, *_ in found:
        if dt.date(2027, 1, int(d)).strftime('%A') != w: out.append(f'{who}: page weekday {w} Jan {d} is not a 2027 date')
    ours = {(s['date'], s['time']) for s in p['sessions']}
    if live != ours: out.append(f'{who}: ours {sorted(ours)} / ces.tech {sorted(live)}')
    for s in p['sessions']:
        for k in ('title', 'location'):
            if norm(s[k]) not in norm(t): out.append(f'{who}: {k} differs: {s[k]}')
    return out
def event(e):
    u = e['signup'] if e['signup'].startswith('https') else e['source']
    code, h = get(u)
    if code != '200': return [f"{e['title']}: page answered {code}"]
    m = re.search(r'"startDate":\s*"([^"]+)"', h); z = re.search(r'"endDate":\s*"([^"]+)"', h)
    if not m:
        d = DAY(e['date']); return [] if f'January {d.day}' in text(h) else [f"{e['title']}: no date found on page, check by hand"]
    f = lambda s: dt.datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(LA)
    a = f(m[1]); b = f(z[1]) if z else None; c = lambda x: x.strftime('%I:%M %p').lstrip('0')
    live = (a.date(), f'{c(a)} - {c(b)}' if b else c(a))
    return [] if live == (DAY(e['date']), e['time']) else [f"{e['title']}: ours {e['date']} {e['time']} / host {live[0]} {live[1]}"]
with cf.ThreadPoolExecutor(10) as x:
    for r in list(x.map(person, DB['investors'])) + list(x.map(event, [e for e in DB['events'] if e.get('investorEvent')])): bad += r
for e in DB['events']:
    if not dt.date(2027, 1, 4) <= DAY(e['date']) <= dt.date(2027, 1, 9): say(e['title'], 'outside CES week')
print(f"{len(DB['investors'])} people and {sum(1 for e in DB['events'] if e.get('investorEvent'))} investor events checked, {len(bad)} differences")
print('\n'.join(bad))
