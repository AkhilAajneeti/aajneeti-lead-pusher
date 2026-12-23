/* Lead Pusher - CSV -> phone filter -> CRM (via the /api/lead proxy) */
'use strict';

/* Which CRM this page posts to. Each page sets window.CRM before loading this
   file; an unknown or missing value falls back to the MultiClient CRM, which is
   what index.html has always been. Everything that differs between the two -
   endpoint, field names, phone shape - comes from the profile, so there is one
   copy of this logic rather than one per CRM. */
const PROFILE = LeadLib.profile(window.CRM);
const API = PROFILE.api;

/* Pure logic (CSV parsing, phone repair, field list) lives in lib.js so it can
   be unit-tested under Node. See test.js. */
const { EMAIL_ISH, parseCSV, findHeaderRow, fixPhone, fixEmail,
        missingRequired, normaliseOption } = LeadLib;
const FIELDS = PROFILE.fields;

/* The memory of everything already posted from this browser, kept per CRM: the
   same lead may legitimately go to both. Reading localStorage can itself throw
   (Safari private browsing), so it is probed rather than assumed; the history
   then reports itself unavailable and the tool still runs, just without the
   guard. */
function localStore() {
  try {
    const t = '__probe__';
    window.localStorage.setItem(t, '1');
    window.localStorage.removeItem(t);
    return window.localStorage;
  } catch (e) {
    return null;
  }
}
const HISTORY = LeadLib.createHistory(localStore(), PROFILE.key);

/* ---------- state ---------- */
const S = {
  rows: [], headers: [], map: {}, fixed: {}, prepared: [],
  filter: 'ready', running: false, stop: false, results: [], fileName: '',
};

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
));

/* =========================================================
   Step 1 - file in
   ========================================================= */
function onFile(file) {
  if (!file) return;
  S.fileName = file.name;

  const fr = new FileReader();
  fr.onload = () => {
    const all = parseCSV(fr.result).filter((r) => r.some((c) => c.trim() !== ''));
    if (!all.length) { alert('That file has no rows in it.'); return; }

    const h = findHeaderRow(all);
    S.headers = all[h].map((c) => c.trim());
    S.rows = all.slice(h + 1).map((r) => {
      const o = {};
      S.headers.forEach((k, i) => { o[k] = (r[i] || '').trim(); });
      return o;
    });

    $('#file-info').textContent = file.name + ' - ' + S.rows.length.toLocaleString()
      + ' data rows, ' + S.headers.length + ' columns (header found on line ' + (h + 1) + ')';

    buildMapping();
    $('#step-map').classList.remove('hidden');
    $('#step-map').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  fr.onerror = () => alert('Could not read that file.');
  fr.readAsText(file);
}

/* =========================================================
   Step 2 - column mapping (exact header match first, then aliases)
   ========================================================= */
function autoPick(f) {
  const lower = S.headers.map((h) => h.toLowerCase());
  let i = lower.indexOf(f.label.toLowerCase());
  if (i !== -1) return S.headers[i];
  for (const a of f.alias) {
    i = lower.indexOf(a);
    if (i !== -1) return S.headers[i];
  }
  return f.fixed ? '__fixed__' : '';
}

function buildMapping() {
  const box = $('#mapping');
  box.innerHTML = '';

  FIELDS.forEach((f) => {
    const picked = autoPick(f);
    S.map[f.key] = picked;
    S.fixed[f.key] = f.fixed || '';

    const opts = S.headers.map((h) => '<option value="' + esc(h) + '"'
      + (h === picked ? ' selected' : '') + '>' + esc(h) + '</option>').join('');

    /* A field with a fixed vocabulary gets a dropdown of the accepted values
       rather than a free-text box, so a sector cannot be mistyped. */
    const valueControl = f.options
      ? '<select id="v-' + f.key + '" class="fld-val"'
        + (picked === '__fixed__' ? '' : ' hidden') + '>'
        + '<option value="">- pick a value -</option>'
        + f.options.map((o) => '<option value="' + esc(o) + '"'
          + (o === f.fixed ? ' selected' : '') + '>' + esc(o) + '</option>').join('')
        + '</select>'
      : '<input type="text" id="v-' + f.key + '" class="fld-val"'
        + ' placeholder="value used for every row" value="' + esc(f.fixed || '') + '"'
        + (picked === '__fixed__' ? '' : ' hidden') + '>';

    const d = document.createElement('div');
    d.className = 'fld';
    d.innerHTML = '<label for="m-' + f.key + '"><code>' + f.label + '</code>'
      + (f.req ? ' <span class="req">*</span>' : '') + '</label>'
      + '<select id="m-' + f.key + '">'
      + '<option value="">- leave empty -</option>'
      + '<option value="__fixed__">- fixed value -</option>'
      + opts
      + '</select>'
      + valueControl;
    box.appendChild(d);

    /* By id, not by tag: an options field has two selects in here. */
    const sel = d.querySelector('#m-' + f.key);
    const val = d.querySelector('#v-' + f.key);
    if (picked === '__fixed__') sel.value = '__fixed__';

    sel.addEventListener('change', () => {
      S.map[f.key] = sel.value;
      val.hidden = sel.value !== '__fixed__';
    });
    const read = () => { S.fixed[f.key] = val.value; };
    val.addEventListener('input', read);
    val.addEventListener('change', read);
  });
}

function valueOf(row, key) {
  const m = S.map[key];
  if (!m) return '';
  if (m === '__fixed__') return (S.fixed[key] || '').trim();
  return (row[m] || '').trim();
}

/* =========================================================
   Step 3 - validate and classify every row
   ========================================================= */
function prepare() {
  /* Catch unmapped required fields here, rather than letting every row fail
     validation one by one and showing 2,000 identical rejections. */
  const unmapped = FIELDS.filter((f) => f.req).filter((f) => {
    const m = S.map[f.key];
    if (!m) return true;
    if (m === '__fixed__') return (S.fixed[f.key] || '').trim() === '';
    return false;
  });
  if (unmapped.length) {
    alert('These fields are required and not set yet:\n\n'
      + unmapped.map((f) => '  • ' + f.label).join('\n')
      + '\n\nPick the column it came from, or choose "fixed value" and type one'
      + '\nto use for every row.');
    return;
  }

  const swapOn = $('#opt-swap').checked;
  const dupeOn = $('#opt-dupes').checked;
  const histOn = $('#opt-history').checked;
  const seen = new Map();
  S.prepared = [];

  S.rows.forEach((row, i) => {
    let phoneRaw = valueOf(row, 'phoneNumber');
    let email = valueOf(row, 'emailAddress');

    /* The Prestige sheet had 156 rows with these two the wrong way round. */
    let swapped = false;
    if (swapOn && email && EMAIL_ISH.test(phoneRaw) && !EMAIL_ISH.test(email)) {
      const t = phoneRaw; phoneRaw = email; email = t;
      swapped = true;
    }

    const fix = fixPhone(phoneRaw, PROFILE.phone);
    const mail = fixEmail(email);

    /* Built from the profile, so adding a CRM needs no change here. */
    const lead = {};
    FIELDS.forEach((f) => {
      if (f.key === 'phoneNumber') { lead[f.key] = fix.value; return; }
      if (f.key === 'emailAddress') { lead[f.key] = mail.value; return; }
      lead[f.key] = valueOf(row, f.key) || f.fixed || '';
    });

    const notes = [];
    if (swapped) notes.push('phone and email were swapped');
    if (mail.why) notes.push(mail.why);
    if (fix.why) notes.push(fix.why);

    /* Fields with a known vocabulary, currently just cSector. A loose spelling
       is rewritten to the canonical one. A value that is not in the list is
       sent as typed and flagged, not blocked: the list has already proved
       incomplete once, and the CRM is the authority on what it accepts. */
    FIELDS.forEach((f) => {
      if (!f.options || !lead[f.key]) return;
      const canon = normaliseOption(lead[f.key], f.options);
      if (canon === null) {
        notes.push(f.label + ' "' + lead[f.key] + '" is not in the known list, sending as typed');
        return;
      }
      if (canon !== lead[f.key]) notes.push(f.label + ' read as "' + canon + '"');
      lead[f.key] = canon;
    });

    let state;
    if (!fix.ok) {
      state = 'bad';
    } else if (missingRequired(lead, FIELDS).length) {
      state = 'bad';
      notes.push('missing required: ' + missingRequired(lead, FIELDS).join(', '));
    } else if (histOn && HISTORY.has(fix.value)) {
      /* Posted from this browser before, in some earlier upload. Checked
         before the in-file duplicate test so the reason given is the real
         one. */
      state = 'sent';
      notes.push('already posted to ' + PROFILE.label + ' earlier');
    } else if (dupeOn && seen.has(fix.value)) {
      state = 'dupe';
      notes.push('same number as row ' + seen.get(fix.value));
    } else {
      state = notes.length ? 'fixed' : 'ready';
      seen.set(fix.value, i + 1);
    }

    S.prepared.push({
      line: i + 1, lead: lead, state: state, phoneOk: fix.ok,
      note: notes.join('; '), raw: phoneRaw, result: null,
    });
  });

  renderReview();
  $('#step-review').classList.remove('hidden');
  $('#step-review').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

const sendable = () => S.prepared.filter((p) => p.state === 'ready' || p.state === 'fixed');

const stat = (cls, v, label) => '<div class="stat ' + cls + '"><b>'
  + (typeof v === 'number' ? v.toLocaleString() : v) + '</b><span>' + label + '</span></div>';

function renderReview() {
  const n = (s) => S.prepared.filter((p) => p.state === s).length;
  const go = sendable().length;

  $('#stats').innerHTML = stat('acc', S.prepared.length, 'rows in file')
    + stat('ok', go, 'will be sent')
    + stat('warn', n('fixed'), 'repaired')
    + stat('warn', n('dupe'), 'duplicates')
    + stat('acc', n('sent'), 'already sent')
    + stat('bad', n('bad'), 'rejected');

  $('#post-count').textContent = go.toLocaleString();
  $('#btn-post').disabled = go === 0;
  renderPreview();
}

function renderPreview() {
  const list = S.prepared.filter((p) => p.state === S.filter);
  const show = list.slice(0, 300);

  $('#preview tbody').innerHTML = show.map((p) => '<tr>'
    + '<td class="t-dim">' + p.line + '</td>'
    + '<td>' + esc(p.lead.firstName || '-') + '</td>'
    + '<td class="mono' + (p.phoneOk ? '' : ' t-bad') + '">'
    + esc(p.phoneOk ? p.lead.phoneNumber : p.raw) + '</td>'
    + '<td>' + esc(p.lead.emailAddress || '-') + '</td>'
    + '<td>' + esc(p.lead.addressCity || '-') + '</td>'
    + '<td class="note">' + esc(p.note || '-') + '</td>'
    + '</tr>').join('') || '<tr><td colspan="6" class="t-dim">Nothing in this group.</td></tr>';

  $('#preview-note').textContent = list.length > show.length
    ? 'Showing the first 300 of ' + list.length.toLocaleString() + '.' : '';
}

/* =========================================================
   Step 4 - post, with concurrency, retries and a stop button
   ========================================================= */
async function postOne(lead, key) {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers['x-access-key'] = key;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(API, {
        method: 'POST', headers: headers, body: JSON.stringify(lead),
      });
      let data = {};
      try { data = await res.json(); } catch (e) { /* non-JSON reply */ }

      if (res.ok && data.ok) return { status: 'ok', detail: String(data.response || 'true') };
      if (res.status === 401) {
        return { status: 'fail', detail: 'access key rejected - check ACCESS_KEY', halt: true };
      }
      if (res.status === 422) {
        return { status: 'fail', detail: data.error || 'rejected by validation' };
      }
      if (res.status >= 400 && res.status < 500) {
        return { status: 'fail', detail: 'HTTP ' + res.status + ' ' + (data.error || '') };
      }
      if (attempt === 3) {
        return { status: 'fail', detail: 'HTTP ' + res.status + ' ' + (data.error || data.response || '') };
      }
    } catch (e) {
      if (attempt === 3) return { status: 'fail', detail: 'network error: ' + e.message };
    }
    await new Promise((r) => setTimeout(r, 600 * attempt));
  }
  return { status: 'fail', detail: 'gave up after 3 tries' };
}

async function run(queue) {
  S.running = true;
  S.stop = false;

  $('#step-run').classList.remove('hidden');
  $('#btn-stop').classList.remove('hidden');
  $('#btn-stop').disabled = false;
  $('#btn-resume').classList.add('hidden');
  $('#btn-post').disabled = true;
  $('#step-run').scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const key = $('#opt-key').value.trim();
  const conc = Number($('#opt-conc').value) || 6;
  const total = queue.length;
  const t0 = Date.now();
  let done = 0, ok = 0, fail = 0, halted = false;

  const tick = () => {
    $('#bar').style.width = (done / total * 100).toFixed(1) + '%';
    const left = done ? Math.round((Date.now() - t0) / done * (total - done) / 1000) : 0;
    $('#runstats').innerHTML = stat('acc', done + ' / ' + total, 'processed')
      + stat('ok', ok, 'posted')
      + stat('bad', fail, 'failed')
      + stat('warn', done && !S.stop ? left + 's' : '-', 'time left');
  };
  tick();

  const logBody = $('#log tbody');
  const logRow = (p, r) => {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td class="t-dim">' + p.line + '</td>'
      + '<td class="' + (r.status === 'ok' ? 't-ok' : 't-bad') + '">' + r.status + '</td>'
      + '<td class="mono">' + esc(p.lead.phoneNumber) + '</td>'
      + '<td class="note">' + esc(r.detail) + '</td>';
    logBody.prepend(tr);
    while (logBody.children.length > 400) logBody.lastChild.remove();
  };

  let next = 0;
  async function worker() {
    while (next < total && !S.stop && !halted) {
      const p = queue[next++];
      const r = await postOne(p.lead, key);
      if (r.halt) { halted = true; S.stop = true; }

      p.result = r.status;
      S.results.push({
        line: p.line, status: r.status, phone: p.lead.phoneNumber,
        name: p.lead.firstName, detail: r.detail,
      });
      if (r.status === 'ok') {
        ok++;
        /* Only a confirmed success is remembered. A failure, a timeout or a
           stop must stay sendable - the alternative is quietly losing a lead,
           which is worse than a duplicate. */
        HISTORY.add(p.lead.phoneNumber);
        /* Held in memory and written in batches: one write per lead would
           re-serialise a growing object on every row. */
        if (ok % 20 === 0) saveHistory();
      } else fail++;
      done++;
      logRow(p, r);
      if (done % 5 === 0 || done === total) tick();
    }
  }

  await Promise.all(Array.from({ length: Math.min(conc, total) }, worker));
  saveHistory();
  tick();

  S.running = false;
  $('#btn-stop').classList.add('hidden');
  $('#btn-dl-report').classList.remove('hidden');
  if (fail) $('#btn-dl-failed').classList.remove('hidden');

  const remaining = sendable().filter((p) => !p.result).length;
  if (remaining) $('#btn-resume').classList.remove('hidden');
  $('#btn-post').disabled = remaining === 0;

  if (halted) {
    alert('Stopped: the proxy rejected the access key. Fix it, then press Resume.');
  } else if (S.stop) {
    alert('Stopped. ' + ok + ' posted, ' + remaining + ' still waiting - press Resume to carry on.');
  } else {
    alert('Finished. ' + ok + ' posted, ' + fail + ' failed.');
  }
}

/* ---------- CSV download ---------- */
function download(name, rows) {
  const csv = rows.map((r) => r.map((c) => {
    const s = String(c == null ? '' : c);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n');

  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const base = () => (S.fileName || 'leads').replace(/\.csv$/i, '');

/* =========================================================
   The already-posted history
   ========================================================= */
function saveHistory() {
  const ok = HISTORY.save();
  renderHistory();
  return ok;
}

function renderHistory() {
  const el = $('#hist-state');
  if (!el) return;
  const n = HISTORY.size();
  const err = HISTORY.lastError();

  if (err) {
    el.className = 'hist-state t-bad';
    el.textContent = 'Not protected: ' + err + '. Uploading the same sheet twice'
      + ' would post it twice.';
  } else {
    el.className = 'hist-state';
    el.textContent = n
      ? n.toLocaleString() + ' lead' + (n === 1 ? '' : 's') + ' posted to '
        + PROFILE.label + ' from this browser. They will be skipped next time.'
      : 'Nothing posted from this browser yet.';
  }
  $('#hist-count').textContent = n.toLocaleString();
  $('#btn-hist-dl').disabled = n === 0;
  $('#btn-hist-clear').disabled = n === 0;
}

/* The history lives in this browser only. Export it so the same guard can be
   handed to the CLI (push.js --exclude) or kept as a backup, and so clearing
   it is not a one-way door. */
function wireHistory() {
  if (!$('#hist-state')) return;

  $('#btn-hist-dl').addEventListener('click', () => {
    const a = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([HISTORY.toCSV()], { type: 'text/csv;charset=utf-8' }));
    a.href = url;
    a.download = PROFILE.key + '-posted-history.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  });

  /* Seeding from a CRM export is the way to protect leads posted before this
     existed - the 2,400 already in the CRM, for instance. */
  $('#hist-import').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const fr = new FileReader();
    fr.onload = () => {
      const added = HISTORY.addFromCSV(fr.result, PROFILE.phone);
      if (!saveHistory()) { alert('Could not save: ' + HISTORY.lastError()); return; }
      alert('Added ' + added.toLocaleString() + ' number'
        + (added === 1 ? '' : 's') + ' to the history.'
        + (added ? '' : '\n\nNo new numbers found. Does the file have a phone column?'));
      if (S.prepared.length) prepare();
    };
    fr.readAsText(file);
    e.target.value = '';
  });

  $('#btn-hist-clear').addEventListener('click', () => {
    if (!confirm('Forget all ' + HISTORY.size().toLocaleString() + ' posted numbers'
      + ' for ' + PROFILE.label + '?\n\nThe leads stay in the CRM - this only'
      + ' removes the guard, so uploading an old sheet would post it again.'
      + '\n\nDownload a copy first if you might want it back.')) return;
    HISTORY.clear();
    renderHistory();
    if (S.prepared.length) prepare();
  });

  renderHistory();
}

/* =========================================================
   wiring
   ========================================================= */
$('#file').addEventListener('change', (e) => onFile(e.target.files[0]));

const drop = $('#drop');
drop.addEventListener('click', () => $('#file').click());
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
  e.preventDefault();
  drop.classList.add('hot');
}));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
  e.preventDefault();
  drop.classList.remove('hot');
}));
drop.addEventListener('drop', (e) => onFile(e.dataTransfer.files[0]));

$('#opt-conc').addEventListener('input', (e) => { $('#conc-val').value = e.target.value; });
$('#btn-check').addEventListener('click', prepare);

$$('.tab').forEach((t) => t.addEventListener('click', () => {
  $$('.tab').forEach((x) => x.classList.remove('is-on'));
  t.classList.add('is-on');
  S.filter = t.dataset.f;
  renderPreview();
}));

$('#btn-post').addEventListener('click', () => {
  const queue = sendable().filter((p) => !p.result);
  if (!queue.length) return;
  const msg = 'Post ' + queue.length.toLocaleString() + ' leads into the live CRM?'
    + '\n\nThis cannot be undone from this tool.';
  if (confirm(msg)) run(queue);
});

$('#btn-resume').addEventListener('click', () => {
  const queue = sendable().filter((p) => !p.result);
  if (queue.length) run(queue);
});

$('#btn-stop').addEventListener('click', () => {
  S.stop = true;
  $('#btn-stop').disabled = true;
});

$('#btn-dl-rejected').addEventListener('click', () => {
  const bad = S.prepared.filter((p) => p.state === 'bad' || p.state === 'dupe');
  if (!bad.length) { alert('Nothing was rejected - every row is good.'); return; }
  download(base() + '-rejected.csv',
    [['line', 'name', 'phone as in file', 'email', 'city', 'why']].concat(
      bad.map((p) => [p.line, p.lead.firstName, p.raw, p.lead.emailAddress, p.lead.addressCity, p.note])));
});

$('#btn-dl-report').addEventListener('click', () => {
  download(base() + '-report.csv',
    [['line', 'status', 'name', 'phone', 'detail']].concat(
      S.results.map((r) => [r.line, r.status, r.name, r.phone, r.detail])));
});

$('#btn-dl-failed').addEventListener('click', () => {
  const failed = S.results.filter((r) => r.status !== 'ok');
  download(base() + '-failed.csv',
    [['line', 'name', 'phone', 'detail']].concat(
      failed.map((r) => [r.line, r.name, r.phone, r.detail])));
});

wireHistory();

window.addEventListener('beforeunload', (e) => {
  /* Flush before the tab goes, so a run interrupted between batches still
     remembers what it posted. */
  HISTORY.save();
  if (S.running) { e.preventDefault(); e.returnValue = ''; }
});

/* ---------- proxy health check ---------- */
fetch(API).then((r) => r.json()).then((d) => {
  const el = $('#health');
  el.textContent = d.keyRequired ? 'proxy ready - key required' : 'proxy ready - no key set';
  el.className = 'pill ' + (d.keyRequired ? 'pill-ok' : 'pill-bad');
  el.title = d.keyRequired
    ? 'Protected by ACCESS_KEY.'
    : 'WARNING: no ACCESS_KEY is set, so anyone with this URL can write to your CRM.';
}).catch(() => {
  const el = $('#health');
  el.textContent = 'proxy not reachable';
  el.className = 'pill pill-bad';
  el.title = 'Open this through Cloudflare Pages or "npx wrangler pages dev .", not as a plain file.';
});
