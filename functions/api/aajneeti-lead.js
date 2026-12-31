/**
 * Cloudflare Pages Function  ->  POST /api/aajneeti-lead
 *
 * The Aajneeti CRM, the second target. Same reason for existing as
 * functions/api/lead.js: this endpoint sends no CORS headers and answers
 * OPTIONS preflight with 400, so a browser can never POST to it directly.
 * Confirmed against the live endpoint, not assumed.
 *
 * Two things differ from the MultiClient proxy:
 *   - phoneNumber keeps its +91, same as the other CRM.
 *   - cSector has to be one of a fixed list of values.
 *
 * Optional env vars (Pages > Settings > Environment variables):
 *   ACCESS_KEY            - if set, callers must send it in x-access-key.
 *                           Shared with the other proxy on purpose: one key
 *                           for the whole deployment.
 *   AAJNEETI_UPSTREAM_URL - override the CRM endpoint.
 */

const UPSTREAM_DEFAULT = 'https://api.crm.aajneetiadvertising.com/';

const FIELDS = [
  'firstName', 'phoneNumber', 'emailAddress', 'addressCity',
  'cProjectName', 'cQuestion', 'cSector', 'cSubSector', 'source', 'status',
  /* Optional. Whether this CRM honours a user NAME here rather than an id is
     unconfirmed - it is forwarded as given and left out when blank, so a lead
     without it is unaffected either way. */
  'assignedUserName', 'assignedUserId',
];

/* +91 and 10 digits starting 6-9. Must agree with the phone format on the
   aajneeti profile in lib.js, or the page sends what this refuses. */
const PHONE_RE = /^\+91[6-9]\d{9}$/;

/* Required, and kept in step with AAJNEETI_FIELDS in lib.js by hand: this is
   a Worker and cannot import it. */
const REQUIRED = ['firstName', 'cSector'];

/* Must match CSECTORS in lib.js - test.js parses this array back out and
   compares the two. Used only for canonical spelling, not as a gate. */
const CSECTORS = [
  'HigherEducation', 'Automobiles', 'Political', 'Interior', 'RealEstate',
  'Leasing', 'WebDev', 'DubaiRELG', 'WikipediaBrands', 'WikipediaPoliticians',
  'PlotsRELG', 'B2B', 'GoogleAds', 'FacebookAds', 'LinkedinAds', 'SEO', 'ORM',
  'ContentMarketing', 'AppDev', 'RealEstateCityPages', 'Banquet Hall',
  'Study abroad', 'Contact form', 'CaseStudy', 'PreWedding', 'BridalMakeup',
  'DJMusic', 'FoodCatering', 'LuxuryEventPlanners', 'LuxuryTransportation',
  'PhotographersVideographers', 'WeddingFloralDecor', 'Tour_Travel',
  'CoWorking', 'LogoDesign', 'CRM', 'MoversPackers', 'Solar', 'RELG_Events',
  'Farmhouse', 'FreeholdProperty',
];

/* Must stay identical to crmRejection in lib.js - test.js compares the two.
   A Worker cannot import it. */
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

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-access-key',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

function flat(x) {
  return String(x == null ? '' : x).toLowerCase().replace(/[\s_-]+/g, '');
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export function onRequestGet({ env }) {
  return json({
    ok: true,
    service: 'aajneeti-crm proxy',
    upstream: env.AAJNEETI_UPSTREAM_URL || UPSTREAM_DEFAULT,
    keyRequired: Boolean(env.ACCESS_KEY),
    sectors: CSECTORS.length,
  });
}

export async function onRequestPost({ request, env }) {
  if (env.ACCESS_KEY && request.headers.get('x-access-key') !== env.ACCESS_KEY) {
    return json({ ok: false, error: 'Missing or wrong access key.' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Body is not valid JSON.' }, 400);
  }

  /* Only ever forward the nine fields this CRM expects. */
  const lead = {};
  for (const f of FIELDS) {
    lead[f] = typeof body[f] === 'string' ? body[f].trim() : '';
  }
  if (!lead.source) lead.source = 'website';

  /* Server-side guards, so a bad row cannot reach the CRM even if the page
     that sent it was out of date. */
  if (!PHONE_RE.test(lead.phoneNumber)) {
    return json({
      ok: false, skipped: true,
      error: 'phoneNumber must be +91 followed by 10 digits starting 6-9.',
    }, 422);
  }

  const missing = REQUIRED.filter((k) => !lead[k]);
  if (missing.length) {
    return json({
      ok: false, skipped: true,
      error: 'missing required: ' + missing.join(', '),
      missing,
    }, 422);
  }

  /* Accept a loosely spelled sector and send the canonical value. A sector
     that is not in the list is forwarded as typed rather than refused: the
     list proved incomplete (Farmhouse was missing and every lead carrying it
     was rejected here), and the CRM is the authority on what it accepts.
     The list is still worth keeping for the canonical spelling. */
  const sector = CSECTORS.find((s) => flat(s) === flat(lead.cSector));
  if (sector) lead.cSector = sector;

  /* Send only the fields that actually carry a value. An empty string is not
     "no value" to this CRM - it is a value that fails the format check, which
     is exactly how rows with no email came back refused on emailAddress.
     Required fields and the phone are already checked non-empty above, so
     nothing the CRM needs can be dropped here. */
  for (const k of Object.keys(lead)) {
    if (lead[k] === '') delete lead[k];
  }

  const upstream = env.AAJNEETI_UPSTREAM_URL || UPSTREAM_DEFAULT;
  let res, text;
  try {
    res = await fetch(upstream, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(lead),
    });
    text = await res.text();
  } catch (e) {
    return json({ ok: false, error: 'CRM unreachable: ' + e.message }, 502);
  }

  /* A 2xx is not proof the lead was taken: the CRM answers 200 with a body
     describing a refusal. Report that as a failure so the page does not log
     it green and remember it as posted. */
  const refused = crmRejection(text);
  if (refused) {
    return json({
      ok: false, skipped: true,
      error: refused,
      response: text.slice(0, 300).trim(),
    }, 422);
  }

  return json(
    { ok: res.ok, status: res.status, response: text.slice(0, 300).trim() },
    res.ok ? 200 : 502,
  );
}
