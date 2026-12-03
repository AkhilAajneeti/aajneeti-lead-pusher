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
    'firstName,phoneNumber,emailAddress,addressCity,cProjectName,cQuestion,cSector,cSubSector,source');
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

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
