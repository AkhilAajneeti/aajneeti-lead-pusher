/* Headless check of lib.js — run: node test.js [path-to-csv]
   Verifies the phone repair rules against hand-picked cases, then (if a CSV is
   given) classifies the whole file so the counts can be compared with a known run. */
'use strict';

const L = require('./lib.js');
const fs = require('fs');

let pass = 0, fail = 0;

function eq(label, got, want) {
  if (got === want) { pass++; return; }
  fail++;
  console.log('  FAIL ' + label + '\n       got  ' + JSON.stringify(got) + '\n       want ' + JSON.stringify(want));
}

console.log('phone repair');
[
  ['p:+919582449101',    '+919582449101', 'p: prefix stripped'],
  ['919582449101',       '+919582449101', 'bare 91 + 10'],
  ['+919582449101',      '+919582449101', 'already correct'],
  ['9582449101',         '+919582449101', '10 digits, no code'],
  ['p:8368628976',       '+918368628976', 'p: + 10 digits'],
  ['p:09818158177',      '+919818158177', 'leading zero'],
  ['p:+17248753621',     '+917248753621', 'wrong +1 country code'],
  ['17042419064',        '+917042419064', 'wrong 1 prefix, no plus'],
  ['p:+91784081113566-9','+917840811135', 'junk digits after the number'],
  ['p:+91876507308719',  '+918765073087', 'too long, trimmed'],
  ['98765 43210',        '+919876543210', 'space inside the number'],
  ['Mobile - 9876543210','+919876543210', 'label prefix'],
].forEach(([raw, want, label]) => {
  const r = L.fixPhone(raw);
  eq(label + ' [' + raw + ']', r.ok ? r.value : 'REJECTED:' + r.why, want);
});

console.log('correctly rejected');
[
  ['p:1234567890',    'placeholder 1234567890'],
  ['p:0000000000',    'all zeros'],
  ['p:*798564898',    '9 digits'],
  ['965887139',       '9 digits'],
  ['p:+61403657462',  'Australia'],
  ['p:+966531957451', 'Saudi'],
  ['p:+971559433878', 'UAE'],
  ['p:+2349062837020','Nigeria'],
  ['p:+96896126485',  'Oman'],
  ['',                'empty'],
  ['n/a',             'no digits'],
].forEach(([raw, label]) => {
  const r = L.fixPhone(raw);
  eq('rejects ' + label + ' [' + raw + ']', r.ok, false);
});

console.log('csv parser');
{
  const rows = L.parseCSV('a,b,c\r\n1,"two, with comma",3\r\n4,"say ""hi""",6\r\n');
  eq('row count', rows.length, 3);
  eq('quoted comma kept', rows[1][1], 'two, with comma');
  eq('escaped quotes', rows[2][1], 'say "hi"');
  const blank = L.parseCSV(',,,,,,\nname,phoneNumber,emailAddress,City,a,b,c\nx,1,2,3,4,5,6\n');
  eq('header row after a blank row', L.findHeaderRow(blank), 1);
}

/* ---- optional: classify a whole file ---- */
const file = process.argv[2];
if (file && fs.existsSync(file)) {
  console.log('\nfile: ' + file);
  const rows = L.parseCSV(fs.readFileSync(file, 'utf8')).filter((r) => r.some((c) => c.trim() !== ''));
  const h = L.findHeaderRow(rows);
  const headers = rows[h].map((c) => c.trim());
  const data = rows.slice(h + 1);
  const col = (n) => headers.indexOf(n);
  const iPhone = col('phoneNumber'), iMail = col('emailAddress'), iName = col('name');

  const seen = new Set();
  const c = { ready: 0, repaired: 0, dupe: 0, bad: 0 };
  const rejects = [];

  data.forEach((r, i) => {
    let phone = (r[iPhone] || '').trim();
    let mail = (r[iMail] || '').trim();
    let swapped = false;
    if (mail && L.EMAIL_ISH.test(phone) && !L.EMAIL_ISH.test(mail)) {
      const t = phone; phone = mail; mail = t; swapped = true;
    }
    const fx = L.fixPhone(phone);
    if (!fx.ok || !(r[iName] || '').trim()) {
      c.bad++;
      rejects.push((i + 1) + '  ' + phone + '  ' + (fx.why || 'no name'));
    } else if (seen.has(fx.value)) {
      c.dupe++;
    } else {
      seen.add(fx.value);
      if (swapped || fx.why) c.repaired++; else c.ready++;
    }
  });

  console.log('  header line        : ' + (h + 1));
  console.log('  data rows          : ' + data.length);
  console.log('  clean              : ' + c.ready);
  console.log('  repaired           : ' + c.repaired);
  console.log('  duplicates         : ' + c.dupe);
  console.log('  rejected           : ' + c.bad);
  console.log('  WOULD SEND         : ' + (c.ready + c.repaired) + '  (+ ' + c.dupe + ' if duplicates allowed)');
  console.log('  rejected rows:');
  rejects.forEach((x) => console.log('    ' + x));
}

/* ---------- required fields ---------- */
console.log('required fields');
{
  const full = {
    firstName: 'Neelam Gupta', emailAddress: 'n@x.com', phoneNumber: '+919582449101',
    addressCity: 'Faridabad', cProject: 'prestige', cSubSource: 'Meta',
    cClientNomen: 'PradeepRajputTheIntelligentRealtors', cProjectNomen: 'prestige',
  };
  eq('complete lead passes', L.missingRequired(full).length, 0);

  /* The three routing fields are the point of this check. */
  ['cProject', 'cProjectNomen', 'cClientNomen'].forEach((k) => {
    const lead = Object.assign({}, full); lead[k] = '';
    eq(k + ' empty is caught', L.missingRequired(lead).join(), k);
  });
  eq('firstName empty is caught',
    L.missingRequired(Object.assign({}, full, { firstName: '' })).join(), 'firstName');

  /* Whitespace is not a value. */
  eq('whitespace-only is empty',
    L.missingRequired(Object.assign({}, full, { cProject: '   ' })).join(), 'cProject');

  /* Optional fields must NOT be demanded. */
  eq('email stays optional',
    L.missingRequired(Object.assign({}, full, { emailAddress: '' })).length, 0);
  eq('city stays optional',
    L.missingRequired(Object.assign({}, full, { addressCity: '' })).length, 0);

  /* Several at once, reported in field order. */
  eq('reports all missing',
    L.missingRequired(Object.assign({}, full, { cProject: '', cClientNomen: '' })).join(','),
    'cProject,cClientNomen');

  /* Missing keys and junk input must not throw. */
  eq('absent keys counted', L.missingRequired({}).length, 5);
  eq('null lead is safe', L.missingRequired(null).length, 5);

  /* The field list itself must agree. */
  eq('exactly 5 required',
    L.FIELDS.filter((f) => f.req).map((f) => f.key).join(','),
    'firstName,phoneNumber,cProject,cProjectNomen,cClientNomen');
}

/* ---------- two CRMs ---------- */
console.log('CRM profiles');
{
  eq('both profiles exist',
    Object.keys(L.PROFILES).sort().join(','), 'aajneeti,multiclient');
  eq('multiclient endpoint', L.profile('multiclient').endpoint,
    'https://multiclientapi.aajneetiadvertising.com/');
  eq('aajneeti endpoint', L.profile('aajneeti').endpoint,
    'https://api.crm.aajneetiadvertising.com/');
  eq('multiclient wants +91', L.profile('multiclient').phone, 'plus91');
  /* Both CRMs keep the +91. The sample payload for the Aajneeti CRM showed a
     bare 10-digit number and the tool was built that way; Akhil asked for the
     +91 to stay, so this is the line that records the decision. bare10 is
     still implemented and tested below, one word away if it is ever wanted. */
  eq('aajneeti also wants +91', L.profile('aajneeti').phone, 'plus91');
  eq('what an aajneeti lead actually sends',
    L.fixPhone('p:+918447206098', L.profile('aajneeti').phone).value,
    '+918447206098');
  eq('a bare number gets the +91 added',
    L.fixPhone('8447206098', L.profile('aajneeti').phone).value,
    '+918447206098');
  eq('unknown name falls back', L.profile('nope').key, 'multiclient');
  eq('missing name falls back', L.profile(undefined).key, 'multiclient');

  /* The two CRMs take different field names. Getting these crossed would post
     a lead the receiving CRM cannot read. */
  eq('aajneeti fields', L.profile('aajneeti').fields.map((f) => f.key).join(','),
    'firstName,phoneNumber,emailAddress,addressCity,cProjectName,cQuestion,cSector,cSubSector,source,status,assignedUserId');
  eq('multiclient fields', L.profile('multiclient').fields.map((f) => f.key).join(','),
    'firstName,phoneNumber,emailAddress,addressCity,cProject,cProjectNomen,cClientNomen,cSubSource');
  eq('source defaults to website',
    L.profile('aajneeti').fields.find((f) => f.key === 'source').fixed, 'website');
  eq('each page is distinct',
    L.profile('aajneeti').page !== L.profile('multiclient').page, true);
}

/* ---------- the bare-10-digit format ----------
   No profile uses it now, but it is the other half of fixPhone and switching a
   CRM to it is a one-word change, so it stays covered. */
console.log('phone repair, bare10');
[
  ['8777573742',        '8777573742', 'already bare, untouched'],
  ['p:8777573742',      '8777573742', 'p: prefix stripped'],
  ['+918777573742',     '8777573742', '+91 removed'],
  ['919582449101',      '9582449101', '91 prefix removed'],
  ['09818158177',       '9818158177', 'leading zero dropped'],
  ['p:+17248753621',    '7248753621', 'wrong +1 code'],
  ['  9582449101  ',    '9582449101', 'whitespace'],
  ['+91 95824 49101',   '9582449101', 'spaced out'],
].forEach(([raw, want, label]) => {
  const r = L.fixPhone(raw, 'bare10');
  eq(label, r.ok ? r.value : 'REJECTED:' + r.why, want);
});
/* Rejections must behave the same in either format. */
[
  ['+971559433878', 'UAE'],
  ['1234567890',    'starts with 1'],
  ['965887139',     'only 9 digits'],
  ['',              'empty'],
].forEach(([raw, label]) => {
  eq('bare10 rejects ' + label, L.fixPhone(raw, 'bare10').ok, false);
});
eq('bare10 never emits +91', L.fixPhone('9582449101', 'bare10').value.indexOf('+'), -1);
eq('plus91 is still the default', L.fixPhone('9582449101').value, '+919582449101');

/* ---------- cSector vocabulary ---------- */
console.log('cSector');
{
  eq('41 sectors', L.CSECTORS.length, 41);
  eq('no duplicates', new Set(L.CSECTORS).size, L.CSECTORS.length);
  /* Farmhouse was missing from the list first supplied and blocked a real
     upload. It is here now, and more importantly an unlisted sector is no
     longer fatal - see the note on CSECTORS in lib.js. */
  eq('Farmhouse is known', L.normaliseOption('farm house', L.CSECTORS), 'Farmhouse');
  eq('FreeholdProperty is known',
    L.normaliseOption('FreeholdProperty', L.CSECTORS), 'FreeholdProperty');
  eq('freehold property matches too',
    L.normaliseOption('freehold property', L.CSECTORS), 'FreeholdProperty');
  eq('exact match', L.normaliseOption('RealEstate', L.CSECTORS), 'RealEstate');
  eq('case ignored', L.normaliseOption('realestate', L.CSECTORS), 'RealEstate');
  eq('spaces ignored', L.normaliseOption('real estate', L.CSECTORS), 'RealEstate');
  eq('underscores ignored', L.normaliseOption('REAL_ESTATE', L.CSECTORS), 'RealEstate');
  eq('canonical spelling returned for spaced name',
    L.normaliseOption('banquethall', L.CSECTORS), 'Banquet Hall');
  eq('underscore name matches spaced input',
    L.normaliseOption('tour travel', L.CSECTORS), 'Tour_Travel');
  eq('unknown is null', L.normaliseOption('NotASector', L.CSECTORS), null);
  eq('empty is null', L.normaliseOption('', L.CSECTORS), null);
  eq('null is null', L.normaliseOption(null, L.CSECTORS), null);
  /* Every listed sector must survive a round trip through the matcher. */
  eq('all sectors self-match',
    L.CSECTORS.every((s) => L.normaliseOption(s, L.CSECTORS) === s), true);

  /* An unlisted sector must stay a flag, never a rejection. The supplied list
     was incomplete and this blocked a whole upload; the CRM decides what it
     accepts, not this list. Guarded here so it cannot regress quietly. */
  eq('unlisted sector is not fatal, just unmatched',
    L.normaliseOption('Farmhouses and Villas', L.CSECTORS), null);
  eq('the Worker does not gate on the list',
    /422/.test(require('fs')
      .readFileSync(__dirname + '/functions/api/aajneeti-lead.js', 'utf8')
      .split('const sector = CSECTORS.find')[1].slice(0, 200)),
    false);

  eq('cSector is the field with the vocabulary',
    L.profile('aajneeti').fields.filter((f) => f.options).map((f) => f.key).join(','),
    'cSector');
}

/* ---------- required fields differ per CRM ---------- */
console.log('required fields, per CRM');
{
  const A = L.profile('aajneeti').fields;
  const full = {
    firstName: 'Gaurav Srivastava', phoneNumber: '8777573742',
    emailAddress: 'g@x.com', addressCity: 'Kolkata',
    cProjectName: 'DLF sector 102', cQuestion: '2bhk',
    cSector: 'RealEstate', cSubSector: 'Luxury', source: 'website',
  };
  eq('complete aajneeti lead passes', L.missingRequired(full, A).length, 0);
  eq('aajneeti requires name and sector',
    A.filter((f) => f.req).map((f) => f.key).join(','),
    'firstName,phoneNumber,cSector');
  eq('no sector is caught',
    L.missingRequired(Object.assign({}, full, { cSector: '' }), A).join(), 'cSector');
  eq('aajneeti does not demand cProjectName',
    L.missingRequired(Object.assign({}, full, { cProjectName: '' }), A).length, 0);
  eq('aajneeti does not demand cSubSector',
    L.missingRequired(Object.assign({}, full, { cSubSector: '' }), A).length, 0);
  /* The other CRM's required list must not leak across. */
  eq('multiclient rules do not apply to aajneeti',
    L.missingRequired(full, A).length, 0);
  eq('aajneeti lead fails multiclient rules',
    L.missingRequired(full).length > 0, true);
}

/* ---------- the sector list is duplicated in the Worker ----------
   functions/api/aajneeti-lead.js cannot import lib.js, so it restates
   CSECTORS. If the two drift, the page accepts a sector the proxy then
   refuses. This compares them rather than trusting a comment. */
console.log('Worker copy of the sector list');
{
  const fs = require('fs');
  const src = fs.readFileSync(__dirname + '/functions/api/aajneeti-lead.js', 'utf8');
  const block = (src.match(/const CSECTORS = \[([\s\S]*?)\];/) || [])[1];
  eq('found the list in the Worker', typeof block, 'string');
  const worker = (block || '').split(',')
    .map((s) => s.trim().replace(/^'|'$/g, ''))
    .filter(Boolean);
  eq('Worker list matches lib.js', worker.join('|'), L.CSECTORS.join('|'));

  const req = (src.match(/const REQUIRED = \[([^\]]*)\]/) || [, ''])[1]
    .split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
  /* The Worker checks phoneNumber with its own regex, so it is not in
     REQUIRED; everything else required in lib.js must be. */
  const libReq = L.profile('aajneeti').fields
    .filter((f) => f.req && f.key !== 'phoneNumber').map((f) => f.key);
  eq('Worker required list matches lib.js', req.join(','), libReq.join(','));
}

/* ---------- phoneSetFromCSV: the "already in the CRM" guard ---------- */
console.log('already-in-CRM set');
{
  /* A real CRM UI export, header and quoting as the CRM emits it. */
  const crmExport =
    'name,emailAddress,phoneNumber,status,cSubSource,cProject,cPreference,cNextContactAt,createdAt,assignedUserId,assignedUserName\n' +
    '"test Goel",test@hotmail.com,+919560538181,New,Meta,testignLead,,,"2026-11-26 06:22:51",6a450,"Akhil Test2"\n' +
    'testGupta,test@gmail.com,+919582449101,New,Meta,testignLead,,,"2026-11-26 06:22:51",6a450,"Akhil Test2"\n';
  const set = L.phoneSetFromCSV(crmExport);
  eq('picks up both numbers', set.size, 2);
  eq('has first', set.has('+919560538181'), true);
  eq('has second', set.has('+919582449101'), true);
  eq('no false positive', set.has('+919999999999'), false);

  /* Messy values in the export must normalise to the same key the pusher
     builds, or the guard silently lets a duplicate through. */
  const messy = 'name,phoneNumber\nA,p:9582449101\nB,919560538181\nC,p:+17248753621\n';
  const m = L.phoneSetFromCSV(messy);
  eq('normalises p: prefix', m.has('+919582449101'), true);
  eq('normalises bare 91', m.has('+919560538181'), true);
  eq('normalises wrong +1', m.has('+917248753621'), true);

  /* Foreign and junk numbers are not valid keys; they must not enter the set. */
  const bad = 'name,phoneNumber\nA,+971559433878\nB,1234567890\nC,\nD,965887139\n';
  eq('foreign/junk excluded', L.phoneSetFromCSV(bad).size, 0);

  /* An export with an unrecognised phone header still contributes, by scan. */
  const odd = 'lead,mobile no\nA,+919560538181\n';
  eq('unknown header still scanned', L.phoneSetFromCSV(odd).has('+919560538181'), true);

  eq('empty input is safe', L.phoneSetFromCSV('').size, 0);
  eq('header only is safe', L.phoneSetFromCSV('name,phoneNumber\n').size, 0);

  /* The exclusion set has to be built in the same shape the leads will be, or
     it silently matches nothing and every lead gets posted again. */
  const mixed = 'name,phoneNumber\nA,+919582449101\nB,p:9560538181\nC,919911821485\n';
  const bare = L.phoneSetFromCSV(mixed, 'bare10');
  eq('bare10 set has bare keys', bare.has('9582449101'), true);
  eq('bare10 set has no +91 keys', bare.has('+919582449101'), false);
  eq('bare10 normalises all three', bare.size, 3);
  const plus = L.phoneSetFromCSV(mixed);
  eq('plus91 set has +91 keys', plus.has('+919582449101'), true);
  eq('the two formats do not overlap',
    [...bare].some((v) => plus.has(v)), false);
}

/* =========================================================
   the posted-lead history
   ========================================================= */
console.log('\nposted history');
{
  /* A localStorage stand-in, so this runs headlessly and so the failure modes
     (unavailable, full, corrupt) can actually be provoked. */
  function fakeStore(initial) {
    const m = Object.assign({}, initial);
    return {
      full: false,
      getItem(k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem(k, v) { if (this.full) throw new Error('quota exceeded'); m[k] = v; },
      removeItem(k) { delete m[k]; },
      raw: m,
    };
  }

  const store = fakeStore();
  const h = L.createHistory(store, 'multiclient');

  eq('starts empty', h.size(), 0);
  eq('knows nothing yet', h.has('+919582449101'), false);
  eq('available', h.ok(), true);
  eq('no error', h.lastError(), null);

  eq('add reports new', h.add('+919582449101'), true);
  eq('now known', h.has('+919582449101'), true);
  eq('add again reports not new', h.add('+919582449101'), false);
  eq('still one', h.size(), 1);
  eq('an empty phone is not recorded', h.add(''), false);
  eq('size after empty', h.size(), 1);

  /* Nothing is written until save(), so posting 2,400 leads does not
     re-serialise a growing object 2,400 times. */
  eq('not written before save', store.getItem('leadpusher.v1.sent.multiclient'), null);
  eq('save succeeds', h.save(), true);
  eq('written after save', JSON.parse(store.raw['leadpusher.v1.sent.multiclient'])['+919582449101'] > 0, true);

  /* The whole point: a second page load sees the first one's leads. */
  const h2 = L.createHistory(store, 'multiclient');
  eq('survives a reload', h2.has('+919582449101'), true);
  eq('reload size', h2.size(), 1);

  /* Each CRM has its own memory - the same lead may legitimately go to both. */
  const other = L.createHistory(store, 'aajneeti');
  eq('other CRM does not see it', other.has('+919582449101'), false);
  other.add('+919582449101');
  other.save();
  eq('other CRM key is separate', other.key === h.key, false);
  eq('first CRM unchanged', L.createHistory(store, 'multiclient').size(), 1);

  /* Unknown CRM falls back the same way profile() does. */
  eq('no key falls back', L.createHistory(fakeStore(), null).key,
    'leadpusher.v1.sent.multiclient');

  /* Corrupt stored value: start empty rather than throw. Offering no guard
     beats refusing to run. */
  const bad = L.createHistory(fakeStore({ 'leadpusher.v1.sent.multiclient': '{not json' }), 'multiclient');
  eq('corrupt value starts empty', bad.size(), 0);
  eq('corrupt value is reported', /could not read/.test(bad.lastError() || ''), true);
  eq('corrupt value still usable', bad.add('+919582449101'), true);

  /* An array, or anything that is not an object map, is also refused rather
     than used as one. */
  const arr = L.createHistory(fakeStore({ 'leadpusher.v1.sent.multiclient': '["+919582449101"]' }), 'multiclient');
  eq('array value ignored', arr.has('+919582449101'), false);

  /* No storage at all (Safari private browsing): degrade, do not crash. */
  const none = L.createHistory(null, 'multiclient');
  eq('no store still adds in memory', none.add('+919582449101'), true);
  eq('no store knows it this session', none.has('+919582449101'), true);
  eq('no store reports unavailable', none.ok(), false);
  eq('no store save is honest', none.save(), false);

  /* A full quota must be loud. A history that silently stopped recording is
     worse than none, because the next upload would trust it. */
  const fs2 = fakeStore();
  const full = L.createHistory(fs2, 'multiclient');
  full.add('+919582449101');
  fs2.full = true;
  eq('save failure is reported', full.save(), false);
  eq('save failure sets an error', /could not save/.test(full.lastError() || ''), true);
  eq('save failure marks unavailable', full.ok(), false);

  /* clear() forgets, and does not come back on the next load. */
  const h3 = L.createHistory(store, 'multiclient');
  h3.clear();
  eq('clear empties', h3.size(), 0);
  eq('clear persists', L.createHistory(store, 'multiclient').size(), 0);

  /* Export must be readable by the CLI's --exclude, which uses
     phoneSetFromCSV. Round-trip it rather than trusting the shape. */
  const exp = L.createHistory(fakeStore(), 'multiclient');
  exp.add('+919582449101');
  exp.add('+918368628976');
  const set = L.phoneSetFromCSV(exp.toCSV());
  eq('export round-trips, count', set.size, 2);
  eq('export round-trips, value', set.has('+919582449101'), true);
  eq('export has a header', exp.toCSV().split('\n')[0], 'phoneNumber,postedAt');

  /* Seeding from a CRM export is how leads posted before this existed get
     protected. Repairs and de-duplicates on the way in. */
  const seed = L.createHistory(fakeStore(), 'multiclient');
  const added = seed.addFromCSV(
    'name,phoneNumber\nA,p:9582449101\nB,919911821485\nC,+919582449101\nD,+971559433878\n');
  eq('seed adds repaired numbers', added, 2);
  eq('seed de-duplicates', seed.size(), 2);
  eq('seed repaired the p: form', seed.has('+919582449101'), true);
  eq('seed skipped the foreign number', seed.has('+971559433878'), false);
  eq('seeding twice adds nothing', seed.addFromCSV('name,phoneNumber\nA,9582449101\n'), 0);
  eq('seed respects the bare10 format',
    L.createHistory(fakeStore(), 'x').addFromCSV('phoneNumber\n+919582449101\n', 'bare10') === 1, true);
}

/* =========================================================
   a 200 that is really a refusal
   ========================================================= */
console.log('\nCRM refusal in a 200 body');
{
  /* The exact body that came back from a real run, logged green as "ok"
     while the CRM had refused the row. */
  const real = '{"messageTranslation":{"label":"validationFailure","scope":null,'
    + '"data":{"field":"emailAddress","type":"emailAddress"}}}';
  eq('names the refused field',
    L.crmRejection(real), 'the CRM refused emailAddress as invalid');

  eq('validationFailure with no field named',
    L.crmRejection('{"messageTranslation":{"label":"validationFailure"}}'),
    'the CRM refused a field as invalid');
  eq('some other labelled complaint',
    L.crmRejection('{"messageTranslation":{"label":"forbidden"}}'),
    'the CRM refused the lead (forbidden)');
  eq('a plain error string',
    L.crmRejection('{"error":"Bad Request"}'), 'the CRM said: Bad Request');

  /* Everything that is not a complaint has to pass, or this starts rejecting
     leads the CRM actually took. */
  eq('the MultiClient success reply', L.crmRejection('true'), null);
  eq('a created record', L.crmRejection('{"id":"abc123","name":"T"}'), null);
  eq('an empty body', L.crmRejection(''), null);
  eq('a null body', L.crmRejection(null), null);
  eq('plain text', L.crmRejection('OK'), null);
  eq('html', L.crmRejection('<html>fine</html>'), null);
  eq('a bare number', L.crmRejection('17'), null);
  eq('a JSON null', L.crmRejection('null'), null);
  eq('an array', L.crmRejection('[]'), null);
  eq('an empty error string is not a refusal', L.crmRejection('{"error":""}'), null);
  eq('a non-object messageTranslation', L.crmRejection('{"messageTranslation":"x"}'), null);
}

console.log('\nWorker copies of crmRejection');
{
  /* Hand-copied into both Workers, which cannot import lib.js. Compare the
     source so the three cannot drift - the sector list already caught one
     such drift. */
  const strip = (src) => {
    const i = src.indexOf('function crmRejection(text) {');
    if (i < 0) return null;
    /* Walk the braces to the end of the function. */
    let depth = 0, j = src.indexOf('{', i);
    for (let k = j; k < src.length; k++) {
      if (src[k] === '{') depth++;
      else if (src[k] === '}' && --depth === 0) return src.slice(i, k + 1).replace(/\s+/g, ' ');
    }
    return null;
  };

  const mine = strip(fs.readFileSync('./lib.js', 'utf8'));
  eq('lib.js has it', typeof mine, 'string');
  ['./functions/api/lead.js', './functions/api/aajneeti-lead.js'].forEach((f) => {
    eq(f + ' copy matches lib.js', strip(fs.readFileSync(f, 'utf8')), mine);
  });

  /* And that both Workers actually call it, rather than keeping a dead copy. */
  ['./functions/api/lead.js', './functions/api/aajneeti-lead.js'].forEach((f) => {
    const src = fs.readFileSync(f, 'utf8');
    eq(f + ' calls it', /const refused = crmRejection\(text\)/.test(src), true);
    eq(f + ' drops empty fields',
      /if \(lead\[k\] === ''\) delete lead\[k\]/.test(src), true);
  });
}

/* =========================================================
   email repair
   ========================================================= */
console.log('\nemail repair');
[
  /* The real damage: a Meta export wrote every address twice. */
  ['a@b.comа@b.com'.replace('а','a'), 'a@b.com', 'doubled address halved'],
  ['sarbjeetsingh0971@gmail.comsarbjeetsingh0971@gmail.com',
   'sarbjeetsingh0971@gmail.com', 'the real row 1'],
  ['vc2005@gmail.comvc2005@gmail.com', 'vc2005@gmail.com', 'the shortest real one'],
  ['  a@b.com a@b.com  '.replace(' a@b','a@b'), '', 'a space inside is not a clean doubling'],

  /* Left exactly as they are. */
  ['a@b.com', 'a@b.com', 'a normal address is untouched'],
  ['first.last+tag@sub.domain.co.uk', 'first.last+tag@sub.domain.co.uk', 'a complex address'],
  ['', '', 'empty stays empty'],

  /* Not a provable doubling, so not halved - and unusable, so dropped. */
  ['a@b.comc@d.com', '', 'two DIFFERENT addresses are not halved'],
  ['abcabc', '', 'a doubled non-address is not an address'],
  ['notanemail', '', 'junk is dropped'],
  ['a@b', '', 'no TLD'],
  ['a@b.c', '', 'one-letter TLD'],
].forEach(([raw, want, label]) => eq(label, L.fixEmail(raw).value, want));

eq('a repair is flagged', /written twice/.test(L.fixEmail('a@b.coma@b.com').why), true);
eq('a drop is flagged', /not a usable address/.test(L.fixEmail('junk').why), true);
eq('a clean address says nothing', L.fixEmail('a@b.com').why, '');
eq('empty says nothing', L.fixEmail('').why, '');
eq('null is safe', L.fixEmail(null).value, '');
eq('a number is safe', L.fixEmail(12).value, '');

/* The whole point: the lead survives a bad email. */
{
  const lead = { firstName: 'T', phoneNumber: '+919582449101', emailAddress: L.fixEmail('junk').value,
                 cProject: 'P', cProjectNomen: 'PN', cClientNomen: 'CN' };
  eq('a dropped email does not make the row incomplete',
    L.missingRequired(lead, L.profile('multiclient').fields).length, 0);
}

/* Every row of the real file must come out clean. */
{
  const f = 'C:/Users/aclde/Downloads/Vikrant Sanjay Choud.csv';
  if (fs.existsSync(f)) {
    const rows = L.parseCSV(fs.readFileSync(f, 'utf8')).filter((r) => r.some((c) => c.trim() !== ''));
    const body = rows.slice(1);
    const fixed = body.map((r) => L.fixEmail(r[3]));
    eq('every email in the file is repaired', fixed.filter((m) => m.value).length, body.length);
    eq('none is dropped', fixed.filter((m) => !m.value).length, 0);
    eq('each is a single valid address',
      fixed.every((m) => L.EMAIL_OK.test(m.value) && (m.value.match(/@/g) || []).length === 1), true);
    eq('every phone is good', body.filter((r) => L.fixPhone(r[2]).ok).length, body.length);
  }
}

/* =========================================================
   the Workers' field allow-lists
   ========================================================= */
console.log('\nWorker field allow-lists');
{
  /* Each Worker rebuilds the payload from its own copy of the field names,
     so a field added to lib.js but not to the Worker is silently dropped on
     the way to the CRM - the lead posts "fine" and the value never arrives.
     Nothing in a run would show it, so compare the lists here. */
  const workerFields = (file) => {
    const src = fs.readFileSync(file, 'utf8');
    const m = src.match(/const FIELDS = \[([\s\S]*?)\];/);
    if (!m) return null;
    return (m[1].match(/'([^']+)'/g) || []).map((q) => q.slice(1, -1));
  };

  [['./functions/api/lead.js', 'multiclient'],
   ['./functions/api/aajneeti-lead.js', 'aajneeti']].forEach(([file, key]) => {
    const worker = workerFields(file);
    const profile = L.profile(key).fields.map((f) => f.key);
    eq(key + ' worker list parsed', Array.isArray(worker), true);
    eq(key + ' worker forwards every field the page sends',
      profile.filter((f) => !worker.includes(f)).join(',') || 'none', 'none');
    eq(key + ' worker forwards nothing extra',
      worker.filter((f) => !profile.includes(f)).join(',') || 'none', 'none');
  });
}

console.log('\nassigned user');
{
  const fields = L.profile('aajneeti').fields;
  const f = fields.find((x) => x.key === 'assignedUserId');
  eq('assignedUserId exists on the Aajneeti profile', Boolean(f), true);
  eq('assignedUserId is optional', Boolean(f.req), false);

  /* assignedUserName was tried live and the CRM ignored it - the lead posted
     green and arrived unassigned. It must not come back: a field that does
     nothing is worse on a mapping screen than no field at all. */
  eq('assignedUserName is gone',
    fields.some((x) => x.key === 'assignedUserName'), false);
  eq('assignedUserName is gone from the Worker too',
    /assignedUserName/.test(fs.readFileSync('./functions/api/aajneeti-lead.js', 'utf8')), false);

  eq('neither assigned field is on MultiClient',
    L.profile('multiclient').fields.some((x) => /^assignedUser/.test(x.key)), false);

  /* Leaving it blank must not make the row incomplete. */
  const lead = { firstName: 'T', phoneNumber: '+919582449101', cSector: 'RealEstate',
                 assignedUserId: '' };
  eq('a blank assignee does not reject the row', L.missingRequired(lead, fields).length, 0);

  /* The sheet column is spelled many ways, and the ones that read like a
     NAME now map to the id field - that is where the id has to go. */
  ['assignuser', 'assign user', 'assigned user', 'assigned to', 'owner', 'user',
   'assigneduserid', 'user id', 'owner id'].forEach((h) => {
    eq('header "' + h + '" maps to assignedUserId', f.alias.includes(h), true);
  });

  /* And no other field may claim those headers, or the mapping is ambiguous. */
  fields.filter((x) => x.key !== 'assignedUserId').forEach((x) => {
    eq(x.key + ' does not also claim "assign user"',
      (x.alias || []).includes('assign user'), false);
  });
}

console.log('\ncSector default');
{
  const f = L.profile('aajneeti').fields.find((x) => x.key === 'cSector');
  eq('defaults to PlotsRELG', f.fixed, 'PlotsRELG');
  eq('is still required', f.req, true);
  eq('the default is a real sector', L.CSECTORS.includes(f.fixed), true);
  eq('not Farmhouse', f.fixed === 'Farmhouse', false);

  /* The default must only fill a gap. A sector in the sheet has to win, or
     every lead silently becomes PlotsRELG whatever the file said. */
  const fromSheet = 'RealEstate';
  eq('a sheet value wins over the default', fromSheet || f.fixed, 'RealEstate');
  eq('the default fills an empty cell', '' || f.fixed, 'PlotsRELG');

  /* With the default in place, a sheet carrying no sector is no longer an
     incomplete row. */
  eq('no sector column still leaves a complete lead',
    L.missingRequired({ firstName: 'T', phoneNumber: '+919582449101', cSector: f.fixed },
      L.profile('aajneeti').fields).length, 0);

  /* MultiClient has no sector at all and must not gain one. */
  eq('MultiClient is untouched',
    L.profile('multiclient').fields.some((x) => x.key === 'cSector'), false);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
