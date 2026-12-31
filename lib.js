/* Pure logic, shared by the browser app and by test.js under Node.
   No DOM in here on purpose, so it can be tested headlessly. */
(function (root) {
  'use strict';

  /* ---------- the 8 fields the MultiClient CRM accepts ----------
     This is the original target. Its own quirk: phoneNumber must be
     +91 followed by 10 digits. See PROFILES at the bottom. */
  const FIELDS = [
    { key: 'firstName',     label: 'firstName',     req: true,  alias: ['name', 'firstname', 'first name', 'full name', 'lead name', 'customer name', 'client name'] },
    { key: 'phoneNumber',   label: 'phoneNumber',   req: true,  alias: ['phonenumber', 'phone', 'phone number', 'mobile', 'mobile number', 'contact', 'contact number', 'number'] },
    { key: 'emailAddress',  label: 'emailAddress',  req: false, alias: ['emailaddress', 'email', 'email address', 'mail', 'e-mail'] },
    { key: 'addressCity',   label: 'addressCity',   req: false, alias: ['city', 'addresscity', 'town', 'location', 'address city'] },
    { key: 'cProject',      label: 'cProject',      req: true,  alias: ['cproject', 'project'] },
    { key: 'cProjectNomen', label: 'cProjectNomen', req: true,  alias: ['projectnomen', 'cprojectnomen', 'project nomen'] },
    { key: 'cClientNomen',  label: 'cClientNomen',  req: true,  alias: ['cclientnomen', 'clientnomen', 'client', 'client nomen'] },
    { key: 'cSubSource',    label: 'cSubSource',    req: false, alias: ['csubsource', 'subsource', 'source'], fixed: 'Meta' },
  ];

  /* ---------- cSector values known for the Aajneeti CRM ----------
     This list is a convenience, NOT a gate. It was supplied as "the list" and
     turned out to be incomplete - Farmhouse is a real sector that was missing
     from it and every lead carrying it was refused. The CRM is the authority
     on what it accepts, so a value that is not here is sent as typed and
     flagged in the row's note, never blocked.

     What the list still earns: a dropdown in the web UI, and matching that
     ignores case, spaces and underscores so "real estate" is sent as the
     canonical "RealEstate" rather than as a second spelling of it. */
  const CSECTORS = [
    'HigherEducation', 'Automobiles', 'Political', 'Interior', 'RealEstate',
    'Leasing', 'WebDev', 'DubaiRELG', 'WikipediaBrands', 'WikipediaPoliticians',
    'PlotsRELG', 'B2B', 'GoogleAds', 'FacebookAds', 'LinkedinAds', 'SEO', 'ORM',
    'ContentMarketing', 'AppDev', 'RealEstateCityPages', 'Banquet Hall',
    'Study abroad', 'Contact form', 'CaseStudy', 'PreWedding', 'BridalMakeup',
    'DJMusic', 'FoodCatering', 'LuxuryEventPlanners', 'LuxuryTransportation',
    'PhotographersVideographers', 'WeddingFloralDecor', 'Tour_Travel',
    'CoWorking', 'LogoDesign', 'CRM', 'MoversPackers', 'Solar', 'RELG_Events',

    /* Added as they turned up in real uploads. Both of these were missing from
       the list first supplied, which is why that list is not a gate. To add
       another, put it here and in the copy in functions/api/aajneeti-lead.js -
       test.js compares the two and will fail if you do only one. */
    'Farmhouse', 'FreeholdProperty',
  ];

  /* ---------- the 9 fields the Aajneeti CRM accepts ----------
     Different field names from the MultiClient CRM. Phone goes out with the
     +91 on it, same as the other CRM - see the profile below. */
  const AAJNEETI_FIELDS = [
    { key: 'firstName',    label: 'firstName',    req: true,  alias: ['name', 'firstname', 'first name', 'full name', 'lead name', 'customer name', 'client name'] },
    { key: 'phoneNumber',  label: 'phoneNumber',  req: true,  alias: ['phonenumber', 'phone', 'phone number', 'mobile', 'mobile number', 'contact', 'contact number', 'number'] },
    { key: 'emailAddress', label: 'emailAddress', req: false, alias: ['emailaddress', 'email', 'email address', 'mail', 'e-mail'] },
    { key: 'addressCity',  label: 'addressCity',  req: false, alias: ['city', 'addresscity', 'town', 'location', 'address city'] },
    { key: 'cProjectName', label: 'cProjectName', req: false, alias: ['cprojectname', 'projectname', 'project name', 'project', 'cproject'] },
    { key: 'cQuestion',    label: 'cQuestion',    req: false, alias: ['cquestion', 'question', 'requirement', 'enquiry', 'query', 'bhk'] },
    /* Defaults to PlotsRELG on Akhil's instruction, 2026-12-31. A sector
       column in the sheet still wins; this only fills rows that have none,
       and the mapping screen shows it so it can be changed per upload. */
    { key: 'cSector',      label: 'cSector',      req: true,  alias: ['csector', 'sector', 'vertical', 'category'], options: CSECTORS, fixed: 'PlotsRELG' },
    { key: 'cSubSector',   label: 'cSubSector',   req: false, alias: ['csubsector', 'subsector', 'sub sector', 'segment'] },
    { key: 'source',       label: 'source',       req: false, alias: ['source', 'leadsource', 'lead source', 'utm_source'], fixed: 'website' },
    /* Standard CRM lead status. Optional, and omitted when blank so the CRM
       applies its own default. */
    { key: 'status',       label: 'status',       req: false, alias: ['status', 'leadstatus', 'lead status', 'stage'] },
    /* Who the lead is assigned to, by internal CRM id.

       Only the id works. assignedUserName was offered alongside it and tried
       against the live CRM on 2026-12-31: the lead posted fine and arrived
       unassigned, so the name is read-only here. It was removed rather than
       left in, because a field that posts green and does nothing is the
       worst kind to leave on a mapping screen.

       Sheet columns spelled assignuser / assigned user / owner map here, so
       put the id in that column, not the person's name. Optional, and
       dropped when blank. */
    { key: 'assignedUserId', label: 'assignedUserId', req: false, alias: ['assigneduserid', 'assignuserid', 'assign user id', 'assigned user id', 'userid', 'user id', 'owner id', 'assignuser', 'assign user', 'assigned user', 'assignedto', 'assigned to', 'owner', 'user', 'assignedusername'] },
  ];

  const EMAIL_ISH = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  /* Country codes we must NOT rewrite into +91 - these are real foreign numbers. */
  const FOREIGN_CC = {
    '966': 'Saudi Arabia', '971': 'UAE', '968': 'Oman', '974': 'Qatar',
    '973': 'Bahrain', '965': 'Kuwait', '234': 'Nigeria', '61': 'Australia',
    '44': 'UK', '65': 'Singapore', '60': 'Malaysia', '977': 'Nepal',
    '880': 'Bangladesh', '92': 'Pakistan', '94': 'Sri Lanka', '27': 'South Africa',
  };

  /* =========================================================
     CSV parsing - quotes, embedded commas/newlines, BOM, CRLF
     ========================================================= */
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, '');
    const rows = [];
    let row = [], cell = '', inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else inQuotes = false;
        } else {
          cell += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(cell); cell = '';
      } else if (c === '\n') {
        row.push(cell); rows.push(row); row = []; cell = '';
      } else if (c !== '\r') {
        cell += c;
      }
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /* The first row that looks like headers rather than data.
     (The Prestige sheet starts with an empty row - this skips it.) */
  function findHeaderRow(rows) {
    const known = new Set(FIELDS.reduce(
      (acc, f) => acc.concat(f.label.toLowerCase(), f.alias), []));
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const cells = rows[i].map((c) => c.trim().toLowerCase()).filter(Boolean);
      if (cells.length < 2) continue;
      if (cells.some((c) => known.has(c))) return i;
    }
    return Math.max(0, rows.findIndex((r) => r.some((c) => c.trim() !== '')));
  }

  /* =========================================================
     Phone repair - the whole point of this tool
     ========================================================= */
  function fixPhone(raw, format) {
    /* 'plus91' (default) -> +919582449101, what the MultiClient CRM wants.
       'bare10'           -> 9582449101,    what the Aajneeti CRM's sample
                                            payload shows. The repair and the
                                            rejections are the same either way;
                                            only the returned shape differs. */
    const bare = format === 'bare10';
    const original = String(raw == null ? '' : raw).trim();
    if (!original) return { ok: false, value: '', why: 'no phone number' };

    /* "p:+919582449101", "ph: 98...", "Mobile - 98..." */
    const stripped = original.replace(/^\s*(p|ph|phone|mob|mobile|tel|no)\s*[:\-.]?\s*/i, '');
    let d = stripped.replace(/\D/g, '');
    if (!d) return { ok: false, value: original, why: 'no digits in the value' };

    let note = '';

    if (d.indexOf('91') === 0 && d.length >= 12) {
      if (d.length > 12) note = 'trimmed extra digits after 91';
      d = d.slice(2, 12);
      /* In bare10 the country code is being removed, which is worth saying.
         In plus91 it is only reformatting, so it stays unremarked. */
      if (bare && !note) note = 'dropped the 91 country code';
    } else if (d.length === 10) {
      /* Already the shape bare10 wants, so nothing happened. */
      if (!bare) note = 'added +91';
    } else if (d.length === 11 && d[0] === '0') {
      d = d.slice(1);
      note = 'dropped the leading 0';
    } else if (d.length === 11 && d[0] === '1') {
      /* Common in this data: +1 pasted instead of +91 on an Indian mobile. */
      d = d.slice(1);
      note = 'wrong +1 country code, read as Indian';
    } else {
      for (const cc in FOREIGN_CC) {
        if (d.indexOf(cc) === 0 && d.length >= cc.length + 8) {
          return {
            ok: false,
            value: '+' + d,
            why: 'foreign number (' + FOREIGN_CC[cc] + ') - the CRM only takes Indian mobiles',
          };
        }
      }
    }

    if (!/^[6-9]\d{9}$/.test(d)) {
      const why = d.length < 10 ? 'only ' + d.length + ' digits - incomplete'
        : d.length > 10 ? d.length + ' digits - too long'
        : 'does not start with 6, 7, 8 or 9';
      return { ok: false, value: original, why: why };
    }
    return { ok: true, value: (bare ? '' : '+91') + d, why: note };
  }

  /* =========================================================
     Which required fields is this lead missing?

     cProject, cProjectNomen and cClientNomen say which client and which
     project a lead belongs to. A lead that reaches the CRM without them
     cannot be routed to anyone, so they are required, not decorative.
     phoneNumber is listed required too, but fixPhone judges it first and
     reports a better reason, so callers check that before calling this.

     Returns an array of field labels, empty when the lead is complete.
     ========================================================= */
  function missingRequired(lead, fields) {
    return (fields || FIELDS)
      .filter(function (f) { return f.req; })
      .filter(function (f) {
        const v = lead == null ? '' : lead[f.key];
        return String(v == null ? '' : v).trim() === '';
      })
      .map(function (f) { return f.label; });
  }

  /* =========================================================
     Build a set of phone numbers that are ALREADY in the CRM.

     The CRM has no GET endpoint, but its web UI exports leads as CSV
     (name,emailAddress,phoneNumber,status,...). Feeding that export back in
     is the only way to avoid re-posting leads that are already there.

     Returns a Set of '+91XXXXXXXXXX' strings. Anything unparseable is
     ignored rather than guessed at.
     ========================================================= */
  function phoneSetFromCSV(text, format) {
    const out = new Set();
    const rows = parseCSV(text);
    if (!rows.length) return out;

    const h = findHeaderRow(rows);
    const phoneField = FIELDS.find((f) => f.key === 'phoneNumber');
    const names = [phoneField.label.toLowerCase()].concat(phoneField.alias);

    let col = -1;
    const header = (rows[h] || []).map((c) => c.trim().toLowerCase());
    for (let i = 0; i < header.length; i++) {
      if (names.indexOf(header[i]) !== -1) { col = i; break; }
    }

    for (let i = h + 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !row.some((c) => c.trim() !== '')) continue;
      /* Known column when we found one; otherwise scan every cell, so an
         export with an unfamiliar header still contributes. */
      const cells = col === -1 ? row : [row[col]];
      for (let j = 0; j < cells.length; j++) {
        const fx = fixPhone(cells[j], format);
        if (fx.ok) { out.add(fx.value); if (col !== -1) break; }
      }
    }
    return out;
  }

  /* =========================================================
     Match a value against a field's fixed vocabulary.

     cSector is the only one of these so far. Comparison ignores case, spaces
     and underscores, so "real estate", "RealEstate" and "REAL_ESTATE" all land
     on the canonical "RealEstate", which is what gets sent. Returns null when
     nothing matches, and the caller decides whether that is fatal.
     ========================================================= */
  function normaliseOption(value, options) {
    const flat = function (x) {
      return String(x == null ? '' : x).toLowerCase().replace(/[\s_-]+/g, '');
    };
    const want = flat(value);
    if (!want) return null;
    for (let i = 0; i < options.length; i++) {
      if (flat(options[i]) === want) return options[i];
    }
    return null;
  }

  /* =========================================================
     Repair an email address, or drop it.

     A Meta lead export arrived with every address written twice with no
     separator - sarbjeet@gmail.comsarbjeet@gmail.com. The CRM refused each
     of those leads outright on emailAddress, so a doubled address cost the
     whole lead, not just the email.

     Halving it is not a guess: it only happens when the first half is
     character-for-character the second half AND that half is a valid
     address. Anything else is left alone.

     An address that is still unusable is dropped rather than sent, and the
     row says so. Email is optional here, so refusing to send a value the CRM
     will reject keeps the lead; sending it loses the lead over a field
     nobody required.
     ========================================================= */
  const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

  function fixEmail(raw) {
    const v = String(raw == null ? '' : raw).trim();
    if (!v) return { value: '', why: '' };

    if (v.length % 2 === 0) {
      const half = v.slice(0, v.length / 2);
      if (half === v.slice(v.length / 2) && EMAIL_OK.test(half)) {
        return { value: half, why: 'email was written twice, repaired' };
      }
    }
    if (EMAIL_OK.test(v)) return { value: v, why: '' };
    return {
      value: '',
      why: 'email "' + v + '" is not a usable address, sending the lead without it',
    };
  }

  /* =========================================================
     Did the CRM refuse this lead while answering 200?

     Both CRMs can reply with an HTTP success and a body that describes a
     refusal - "validationFailure" on a field. Judging by the status code
     alone reported those rows as posted when they were not, and worse, wrote
     them into the already-sent history, so a retry would have skipped them.

     Returns a readable reason, or null when the body does not look like a
     refusal. A body that is not JSON, or is JSON but has no complaint in it,
     counts as success: the CRM is the authority, and this must not start
     rejecting leads it does not understand.
     ========================================================= */
  function crmRejection(text) {
    if (!text) return null;
    let body;
    try { body = JSON.parse(text); } catch (e) { return null; }
    if (!body || typeof body !== 'object') return null;

    const mt = body.messageTranslation;
    if (mt && typeof mt === 'object') {
      const field = mt.data && mt.data.field;
      const label = mt.label || 'refused';
      if (label === 'validationFailure') {
        return field
          ? 'the CRM refused ' + field + ' as invalid'
          : 'the CRM refused a field as invalid';
      }
      return 'the CRM refused the lead (' + label + ')';
    }
    if (typeof body.error === 'string' && body.error) {
      return 'the CRM said: ' + body.error;
    }
    return null;
  }

  /* =========================================================
     A memory of every lead already posted, per CRM.

     The CRM does not de-duplicate, has no read endpoint and no delete, so a
     sheet uploaded twice becomes two sets of leads with no way to undo it.
     The run log only ever guarded one run against one file, and it lives next
     to the CSV, so it disappears when the CSV does.

     This keeps the phone numbers that have actually been posted - confirmed
     success only, never an attempt - so the next upload can skip them no
     matter which file they arrive in.

     `store` is anything with getItem/setItem/removeItem, so this is pure and
     testable; the browser passes localStorage.

     Writes are held in memory and flushed on demand: posting 2,400 leads would
     otherwise re-serialise a growing object 2,400 times.
     ========================================================= */
  const HISTORY_PREFIX = 'leadpusher.v1.sent.';

  function createHistory(store, crmKey) {
    const key = HISTORY_PREFIX + (crmKey || 'multiclient');
    let map = {};
    let dirty = false;
    let error = null;
    let available = true;

    try {
      const raw = store && store.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) map = parsed;
      }
    } catch (e) {
      /* Corrupt or unreadable: start empty rather than throw. Better to offer
         no protection than to refuse to run. */
      map = {};
      error = 'could not read the history (' + e.message + ')';
    }
    if (!store) { available = false; error = 'this browser has no local storage'; }

    function has(phone) {
      return Object.prototype.hasOwnProperty.call(map, phone);
    }
    function add(phone, when) {
      if (!phone || has(phone)) return false;
      map[phone] = when || Math.floor(Date.now() / 1000);
      dirty = true;
      return true;
    }
    function save() {
      if (!dirty || !available) return !dirty;
      try {
        store.setItem(key, JSON.stringify(map));
        dirty = false;
        error = null;
        return true;
      } catch (e) {
        /* Out of quota is the realistic one. Say so loudly: a history that
           silently stopped recording is worse than none, because the next
           upload would trust it. */
        available = false;
        error = 'could not save the history (' + e.message + ')';
        return false;
      }
    }
    function clear() {
      map = {};
      dirty = false;
      try { if (store) store.removeItem(key); } catch (e) { /* nothing useful to do */ }
    }

    return {
      key: key,
      has: has,
      add: add,
      save: save,
      clear: clear,
      size: function () { return Object.keys(map).length; },
      phones: function () { return Object.keys(map); },
      lastError: function () { return error; },
      ok: function () { return available; },
      /* Exported in the same shape phoneSetFromCSV reads, so a history from
         the browser can be handed to the CLI with --exclude. */
      toCSV: function () {
        const rows = ['phoneNumber,postedAt'];
        Object.keys(map).forEach(function (p) {
          rows.push(p + ',' + new Date(map[p] * 1000).toISOString().slice(0, 10));
        });
        return rows.join('\n') + '\n';
      },
      /* Merge a CSV of numbers in, for seeding from a CRM export. */
      addFromCSV: function (text, format) {
        let n = 0;
        phoneSetFromCSV(text, format).forEach(function (p) { if (add(p)) n++; });
        return n;
      },
    };
  }

  /* =========================================================
     The CRMs this tool can post to.

     Each one is a separate endpoint with its own field names and its own idea
     of a phone number, so everything that differs between them lives here and
     nowhere else. app.js picks one via window.CRM, push.js via --crm.
     ========================================================= */
  const PROFILES = {
    multiclient: {
      key: 'multiclient',
      label: 'MultiClient',
      note: 'Prestige and the other MultiClient projects',
      endpoint: 'https://multiclientapi.aajneetiadvertising.com/',
      api: '/api/lead',
      page: 'index.html',
      phone: 'plus91',
      fields: FIELDS,
    },
    aajneeti: {
      key: 'aajneeti',
      label: 'Aajneeti',
      note: 'Aajneeti Advertising CRM, all sectors',
      endpoint: 'https://api.crm.aajneetiadvertising.com/',
      api: '/api/aajneeti-lead',
      page: 'aajneeti.html',
      /* Akhil's call on 2026-12-03: keep the +91. The sample payload for this
         CRM showed a bare 10-digit number, so if a real post is ever refused
         on the number, this is the line to look at. */
      phone: 'plus91',
      fields: AAJNEETI_FIELDS,
    },
  };

  function profile(key) {
    return PROFILES[key] || PROFILES.multiclient;
  }

  const api = {
    FIELDS: FIELDS,
    AAJNEETI_FIELDS: AAJNEETI_FIELDS,
    CSECTORS: CSECTORS,
    PROFILES: PROFILES,
    profile: profile,
    normaliseOption: normaliseOption,
    missingRequired: missingRequired,
    phoneSetFromCSV: phoneSetFromCSV,
    createHistory: createHistory,
    crmRejection: crmRejection,
    fixEmail: fixEmail,
    EMAIL_OK: EMAIL_OK,
    FOREIGN_CC: FOREIGN_CC,
    EMAIL_ISH: EMAIL_ISH,
    parseCSV: parseCSV,
    findHeaderRow: findHeaderRow,
    fixPhone: fixPhone,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LeadLib = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
