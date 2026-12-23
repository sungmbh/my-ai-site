// Checks deep-search output and adds the good rows to data/ces-2027.json.
// Usage: node research/merge.mjs new.json [--dry-run]
import fs from 'node:fs';
const file = new URL('../data/ces-2027.json', import.meta.url);
const db = JSON.parse(fs.readFileSync(file, 'utf8'));
const incoming = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).investors ?? [];
const TYPES = ['Venture Capital', 'Corporate VC', 'Angel Investor', 'Family Office', 'Private Equity', 'Institutional Investor', 'Ecosystem'];
const norm = p => `${p.firstName} ${p.lastName}`.normalize('NFKD').replace(/[^\p{L} ]/gu, '').toLowerCase().trim();
const have = new Set(db.investors.map(norm));
let id = Math.max(...db.investors.map(i => i.id));
let added = 0;
for (const p of incoming) {
  const bad = [];
  for (const k of ['firstName', 'lastName', 'company', 'quote']) if (!p[k]?.trim()) bad.push(`${k} missing`);
  if (!TYPES.includes(p.type)) bad.push('unknown type');
  if (!['program', 'listing'].includes(p.evidence)) bad.push('unknown evidence grade');
  if (!/^https:\/\//.test(p.source ?? '')) bad.push('no https source');
  else if (p.evidence === 'program' && !/(^|\.)ces\.tech$/.test(new URL(p.source).hostname)) bad.push('"program" needs a ces.tech source');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.checked ?? '')) bad.push('checked date missing');
  if (!p.sessions?.length || !p.sessions.every(s => /^Jan [4-9]$/.test(s.date) && s.title)) bad.push('session needs a date from Jan 4 to Jan 9 and a title');
  if (have.has(norm(p))) bad.push('already listed, update by hand');
  if (bad.length) { console.log(`SKIP ${p.firstName} ${p.lastName}: ${bad.join('; ')}`); continue; }
  have.add(norm(p));
  db.investors.push({ id: ++id, firstName: p.firstName, lastName: p.lastName, company: p.company, title: p.title ?? '', type: p.type,
    focus: p.focus ?? '', notes: p.notes ?? '', evidence: p.evidence, returning: false, sessions: p.sessions, source: p.source, quote: p.quote, checked: p.checked });
  added++;
  console.log(`ADD  ${p.firstName} ${p.lastName}, ${p.company}`);
}
console.log(`${added} added, ${incoming.length - added} skipped`);
if (added && !process.argv.includes('--dry-run')) fs.writeFileSync(file, JSON.stringify(db, null, 1));
