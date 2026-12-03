# Aajneeti Lead Pusher

Upload a CSV of leads → it repairs and filters the phone numbers → press **Post** and
they go into the CRM. Runs as static pages plus Cloudflare Pages Functions.

Independent of the portfolio repo — this is its own project.

---

## Two CRMs

There are two targets, one page each, and a toggle in the top bar to switch between them.
The URL always tells you which you are pointed at.

| | MultiClient | Aajneeti |
|---|---|---|
| Page | `/` (`index.html`) | `/aajneeti` (`aajneeti.html`) |
| Endpoint | `multiclientapi.aajneetiadvertising.com` | `api.crm.aajneetiadvertising.com` |
| Proxy | `/api/lead` | `/api/aajneeti-lead` |
| Phone sent as | `+919582449101` | `+919582449101` |
| Project field | `cProject` + `cProjectNomen` | `cProjectName` |
| Client/vertical | `cClientNomen` | `cSector` (known list, not enforced) + `cSubSector` |
| Also | `cSubSource` (default `Meta`) | `cQuestion`, `source` (default `website`) |
| Required | `firstName`, `phoneNumber`, `cProject`, `cProjectNomen`, `cClientNomen` | `firstName`, `phoneNumber`, `cSector` |
| CLI | default | `--crm aajneeti` |

Everything that differs lives in `PROFILES` in `lib.js`. The pages, the CLI and the tests
all read it, so adding a third CRM is a new entry there plus a proxy and a page — not a
new copy of the logic.

Both CRMs take `+91` and 10 digits. `lib.js` also implements a bare 10-digit format,
since the Aajneeti sample payload showed one, but no CRM uses it — switching is the
`phone` value on the profile, and the proxy's `PHONE_RE` has to move with it or the page
will send what the proxy refuses.

### `cSector` (Aajneeti only)

`lib.js` knows 40 sector names. Spelling is matched ignoring case, spaces and
underscores — `real estate`, `RealEstate` and `REAL_ESTATE` all become `RealEstate`,
which is what gets sent, so one sector never arrives under three spellings. The web UI
offers the list as a dropdown.

**The list does not gate anything.** A sector that is not in it is sent **as typed** and
flagged in the row's note. It is a convenience, not a whitelist — the CRM is the
authority on what it accepts.

That was learned the hard way: the list was first treated as complete and a real upload
was refused row by row because `Farmhouse` was missing from it. `Farmhouse` is in the list
now, and more to the point an unlisted value can no longer block anything, in the page,
the CLI or the proxy. A test holds that behaviour in place.

---

## Why the proxy exists (don't remove it)

**Both** CRM endpoints behave the same way, each confirmed against the live endpoint:

- sends **no CORS headers**, and
- answers an `OPTIONS` preflight with **HTTP 400**.

A browser therefore **cannot** POST JSON to it directly — the request is blocked before
it leaves the page. That is why posting from a plain frontend never worked.

The Pages Functions run on Cloudflare's edge, so the browser only talks to your own
origin (same-origin, no CORS) and the edge talks to the CRM server-to-server. They also
sidestep Cloudflare's bot challenge, which rejected non-browser clients.

```
browser ──POST /api/lead ─────────> Pages Function ──POST──> multiclientapi…
browser ──POST /api/aajneeti-lead─> Pages Function ──POST──> api.crm…
         (same origin)               (server-side)
```

Each proxy re-validates server-side, so a stale page cannot push a bad row through, and
each forwards **only** its own CRM's fields — a `cProject` sent to the Aajneeti proxy is
dropped rather than passed on.

---

## Deploy to Cloudflare Pages

### Option A — Git (recommended)

1. Push this folder to a GitHub repo.
2. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Pick the repo and set:
   - **Framework preset:** `None`
   - **Build command:** *(leave empty)*
   - **Build output directory:** `/`
4. **Save and Deploy.**

### Option B — straight from your machine

```bash
npx wrangler pages deploy .
```

### Then set the access key (do this)

**Settings → Environment variables → Add variable**

| Name | Value |
|---|---|
| `ACCESS_KEY` | any long random string |

Without it, **anyone who finds your URL can write leads into your CRM.** With it set, the
page asks for the key and the header badge turns green. Optionally add `UPSTREAM_URL` to
point at a different CRM endpoint.

> Note: changing environment variables requires a redeploy to take effect.

---

## Run it locally

Double-click **`start-tool.bat`**, or in a terminal:

```bash
npm start                     # http://localhost:8788
npm start -- --port 9000      # somewhere else
```

`npm run dev` is the same thing. Nothing needs installing first: the scripts call
`npx wrangler`, which fetches it on the first run (about 20 seconds, once).

Leave the terminal open while you use the tool — closing it stops the server.

Opening `index.html` as a `file://` page will **not** work — there is no `/api/lead` then.
The badge in the top right will say "proxy not reachable".

### Every script

| Command | What it does |
|---|---|
| `npm start` | serve the web UI on 8788 |
| `npm test` | all tests: `lib.js` logic, then `fx.js` against a DOM stand-in |
| `npm run push -- "leads.csv"` | dry run of the CLI (note the `--`) |
| `npm run deploy` | publish to Cloudflare Pages (needs `npx wrangler login` first) |

---

## Command line, no browser (`push.js`)

For bulk runs this is the quickest route. It needs no proxy and no Cloudflare — Node
reaches the CRM directly (CORS only restricts browsers).

**Easiest:** drag a CSV onto **`push.bat`**. It shows a report, then asks before posting.

**Or from cmd:**

```bat
node push.js "C:\path\to\leads.csv"           :: DRY RUN - checks, sends nothing
node push.js "C:\path\to\leads.csv" --post    :: posts, after you type yes
```

| Option | What it does |
|---|---|
| `--post` | actually send; without it you always get a dry run |
| `--allow-dupes` | send duplicate phone numbers too (default: skip) |
| `--limit N` | only the first N sendable rows — good for a 1-row test |
| `--concurrency N` | how many at once, 1–12 (default 6) |
| `--resume` | skip rows already logged as `ok`, to retry a part-finished run |
| `--exclude FILE` | CSV of leads **already in the CRM** — their numbers are skipped. Repeatable. |
| `--key KEY` | send `x-access-key`, for a proxy that has `ACCESS_KEY` set |
| `--set field=value` | force a field on every row, e.g. `--set cProject=prestige`. Repeatable. |
| `--crm NAME` | which CRM: `multiclient` (default) or `aajneeti` |
| `--yes` | skip the confirmation prompt (for scheduled runs) |
| `--url URL` | post somewhere else |
| `--log FILE` | log location (default `<csv>-log.csv`) |

Safety built in: it is a dry run unless you pass `--post`, it then asks you to type `yes`,
`Ctrl+C` stops it cleanly, and every row is logged so `--resume` never double-posts.

### Required fields (MultiClient)

Five fields must have a value or the row is refused — in the browser, in the CLI and
again at the proxy:

| Field | Why it is required |
|---|---|
| `firstName` | the lead is anonymous without it |
| `phoneNumber` | must be `+91` + 10 digits starting 6–9; the CRM rejects anything else |
| `cProject` | which project the lead is for |
| `cProjectNomen` | the project's CRM identifier |
| `cClientNomen` | which client the lead belongs to |

The last three decide **who the lead is routed to**. A lead that lands in the CRM without
them cannot be assigned to anyone, and there is no API to go back and fix it, so they are
refused up front rather than posted blank.

`emailAddress` and `addressCity` stay optional. `cSubSource` defaults to `Meta`.

**If your sheet has no column for one of them**, do not leave it blank — fill it for every
row with `--set`:

```bat
node push.js "leads.csv" --set cProject=prestige
node push.js "leads.csv" --set cProject=prestige --set cClientNomen=PradeepRajput…

:: the other CRM: different fields, and cSector is required
node push.js "leads.csv" --crm aajneeti --set cSector=RealEstate
```

`--set` overrides the sheet, so it also fixes a column that exists but is empty — which is
what the Prestige export looked like. In the web UI, choose *fixed value* on that field
instead; it refuses to continue until every required field is mapped or given one.

### Not re-posting leads that are already in the CRM

The CRM does not de-duplicate and has no read API, so **re-running an old export posts
every row again**. `--resume` only protects you inside one run, against one log file.

Across runs, use `--exclude`. The CRM's web UI can export leads as CSV
(`name,emailAddress,phoneNumber,status,...`); pass that export back in and any lead
already in the CRM is skipped:

```bat
:: 1. in the CRM web UI, export your existing leads  ->  already-in-crm.csv
:: 2. dry run and read the "already in CRM" count
node push.js "new-leads.csv" --exclude "already-in-crm.csv"
:: 3. only then, post what is genuinely new
node push.js "new-leads.csv" --exclude "already-in-crm.csv" --post
```

The numbers in the export are repaired the same way as the input (`p:9582449101`,
`919582449101` and `+919582449101` all match the same lead), so a messy export still
protects you. Foreign and junk numbers can never be valid keys, so they are never
treated as "already there".

**A sensible first run:**

```bat
node push.js "leads.csv"                      :: see the report
node push.js "leads.csv" --post --limit 1     :: send ONE, check the CRM
node push.js "leads.csv" --post --resume      :: send the rest
```

---

## How to use it

1. **Choose your CSV.** Headers are auto-detected; a leading blank row is skipped.
2. **Match your columns.** Auto-mapped from the header names. Any field can be set to
   *fixed value* to send the same text on every row (handy for `cClientNomen`).
3. **Check the numbers.** Four tabs: Ready, Repaired, Duplicates, Rejected. Download the
   rejected rows as CSV before posting if you want to fix them by hand.
4. **Post.** Live progress, time remaining, and a per-row log. **Stop** halts it;
   **Resume** continues with only what hasn't been sent, so nothing is posted twice.
   Afterwards download a full report or just the failed rows.

---

## The phone rules

A row is sent only if the number ends up as `+91` followed by 10 digits starting 6–9.

**Repaired automatically**

| In the file | Sent as | |
|---|---|---|
| `p:+919582449101` | `+919582449101` | `p:` / `ph:` / `Mobile -` prefixes stripped |
| `9582449101` | `+919582449101` | `+91` added |
| `09818158177` | `+919818158177` | leading `0` dropped |
| `p:+17248753621` | `+917248753621` | wrong `+1` instead of `+91` |
| `+91784081113566-9` | `+917840811135` | trailing junk trimmed |
| `98765 43210` | `+919876543210` | spaces and dashes removed |
| email in the phone column | — | phone and email swapped back |

**Rejected, never sent**

| Example | Why |
|---|---|
| `1234567890`, `0000000000` | placeholder junk |
| `965887139` | fewer than 10 digits |
| `+971559433878`, `+966531957451`, `+61403657462` | genuine foreign numbers — the CRM only takes `+91`, and coercing them would corrupt real data |

Duplicate phone numbers are flagged and skipped by default (first occurrence is kept);
untick the option if you want every copy posted.

---

## Tests

```bash
node test.js                 # 27 unit tests on the phone + CSV logic
node test.js sample.csv      # also classify a file and print the breakdown
```

`sample.csv` reproduces every mess found in the real Prestige export.
All the shared logic is in `lib.js`, which has no DOM in it so it can be tested headlessly.

---

## Files

| File | Purpose |
|---|---|
| `index.html` | the four-step UI |
| `styles.css` | styling |
| `lib.js` | CSV parser, phone repair, field list — pure, testable |
| `app.js` | mapping, validation, the posting engine |
| `functions/api/lead.js` | Cloudflare Pages Function: auth, validation, forwards to CRM |
| `test.js` | headless tests |
| `sample.csv` | messy fixture |
| `push.js` | command-line poster, no browser needed |
| `push.bat` | drag a CSV onto this to check then post |
| `start-tool.bat` | double-click to start the web tool |

---

## Good to know

- The CRM **does not de-duplicate**. Posting the same file twice creates duplicate leads.
  The Resume button protects you inside one run, not across reloads.
- The browser also validates, but `functions/api/lead.js` re-validates server-side, so a
  bad number can't reach the CRM even if the page is bypassed.
- Default concurrency is 6 at a time; ~2,400 leads takes about 6 minutes. The slider goes
  to 12 — raise it only if the CRM keeps up.
- The CRM replies with the literal body `true` on success.
