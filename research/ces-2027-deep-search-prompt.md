# CES 2027 investor deep search prompt

Paste everything below the line into Claude (Research on), ChatGPT deep research, Gemini Deep Research or Perplexity.
Attach `data/ces-2027.json` so it only looks for new names. Save its JSON reply as `new.json`, then run
`node research/merge.mjs new.json` to check the rows and add them to the site.

---

You are finding investors who will be in Las Vegas for CES 2027 (January 6-9, 2027; side events from January 4).
I need who is going, who is speaking, and the day, time and room. Today's date matters: use pages from the last 90 days first.

The attached file holds the names I already have. Return new people, or changes to existing ones. I already read the
full CES speaker directory on December 23, 2026 (1,064 profiles), so re-check it only for people added since then.

**Who counts:** venture capital, corporate VC, angels, family offices, private equity, sovereign and pension funds,
accelerators that invest. Consulting partners, "partnerships" job titles and media agencies do not count.

## Where to look, in this order

1. **CES itself.** New profiles at ces.tech/speakers (go letter by letter, and read the bios: many investors have job
   titles that don't say so). Sessions tagged "Investment & Venture Capital". Late changes to the Startup Stage, Great
   Minds, Foundry and C Space programs. The exhibitor session gallery at exhibitors.ces.tech.
2. **Side events.** Open each Luma, Eventbrite, Partiful and Meetup page for January 4-9 in Las Vegas. Read hosts,
   co-hosts, speakers, judges and any public guest list. Start with Silicon Valley Funding Summit, Startup World Cup,
   Silicon Dragon, K-Startup Night, Black Dog Venture Partners, Synexis, Fortune Brainstorm Tech, AgeTech After Dark,
   ShowStoppers and Pepcom. Then work through the side-event directories (Walnut, WhoGoes, Clandestine, CES Party List).
3. **People saying it themselves.** Public posts on LinkedIn, X, Bluesky, Threads, Substack and YouTube. Try:
   "heading to CES", "see you in Vegas", "at CES next week", "DM me if you're at CES", "office hours at CES",
   "CES 2027" with "GP", "partner", "principal", "investor", "scouting". Also search public booking pages:
   "CES 2027" with calendly, cal.com or savvycal.
4. **Podcasts and newsletters.** Episodes and issues from November 2026 on where an investor says they'll be there.
   Search transcripts, not only titles.
5. **Country pavilions.** Search in the local language for delegation and pitch-judge lists: Taiwan (TTA, NSTC:
   "CES 2027 創投 評審"), Korea (KISED, KOTRA: "CES 2027 투자사 심사위원"), Japan (JETRO: "CES 2027 投資家 審査員"),
   France ("CES 2027 investisseurs délégation"), Germany, Netherlands, Italy, Switzerland, Israel.
6. **Corporate VC.** For each of these, find the parent's CES 2027 plan, then a named venture person tied to it: BMW i
   Ventures, Toyota Ventures, Bosch Ventures, Hyundai CRADLE, GM Ventures, Volvo Cars Tech Fund, Samsung Ventures,
   Samsung Catalyst Fund, LG, Intel Capital, Qualcomm Ventures, Panasonic, Sony, Citi Ventures, Amex Ventures, co-pace.
   A booth alone doesn't prove the venture team is there.
7. **Portfolio trail.** Take the Eureka Park exhibitor list, look up each startup's lead investors, and flag funds with
   three or more companies on the floor. Then look for a named partner who says they're going. Without that statement,
   the fund goes in `leads`, never in `investors`.
8. **Last year's list.** Entries marked `returning: true` were on my 2026 list. For other well-known 2026 speakers and judges, look for a 2027 statement. Being there in 2026
   proves nothing about 2027.

## Evidence rules

- Open the page and copy the exact sentence that proves attendance into `quote`. A search snippet isn't proof.
- Grade each person:
  - `program`: named on an official ces.tech page for 2027.
  - `listing`: named by a side-event organizer for 2027, or said it publicly themselves.
  - Anything weaker goes in `leads`: "usually attends", sample lists, 2026 pages, firm-level hints, attendee-list sellers.
- Check that the page is about 2027. Many pages reuse 2026 text.
- If two pages disagree on time, venue or speaker, report both in `conflicts`. Don't pick one.
- Never fill a gap by guessing. Leave the field empty. No guessed emails, LinkedIn URLs, check sizes or portfolios.
- Use public pages only. No logins, no paid attendee lists, no hotel, flight or private contact details.

## Stop when

You've covered all eight source groups and the last 20 pages opened gave no new name. Say which groups gave nothing.

## Output

First a short summary: new names by evidence grade, sources that worked, sources that gave nothing. Then one JSON block:

```json
{
  "investors": [
    {
      "firstName": "", "lastName": "", "company": "", "title": "",
      "type": "Venture Capital | Corporate VC | Angel Investor | Family Office | Private Equity | Institutional Investor | Ecosystem",
      "focus": "comma separated, from their own bio",
      "notes": "one factual sentence",
      "evidence": "program | listing",
      "sessions": [{ "date": "Jan 7", "time": "4:00 PM - 4:40 PM", "location": "", "title": "" }],
      "source": "https://...", "quote": "exact sentence from the source", "checked": "YYYY-MM-DD"
    }
  ],
  "leads": [{ "name": "", "firm": "", "why": "", "source": "", "how_to_confirm": "" }],
  "conflicts": [{ "what": "", "version_a": "", "source_a": "", "version_b": "", "source_b": "" }]
}
```

If someone is attending with no fixed session, use one entry with title "Attending, no session listed", the date they
gave, and empty time and location.
