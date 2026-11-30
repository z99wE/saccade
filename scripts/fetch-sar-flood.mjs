// Real-data ingestion, tier 2: Sentinel-1 SAR via Copernicus Data Space.
// This is the tier that produces DETERMINISTIC water masks for REAL events
// (same Otsu pipeline as the synthetic generator, applied to real GRD tiles).
//
// REQUIRES one free registration: https://dataspace.copernicus.eu/ (no card,
// no cost). Then either set env vars or `wrangler secret`-style local export:
//   export CDSE_USERNAME=you@example.com
//   export CDSE_PASSWORD=...
//
// This scaffold verifies credentials and lists available GRD products over the
// configured bbox/date; the download + Otsu-mask step reuses the exact math in
// scripts/generate-tasks.mjs and lands in the same task JSON shape.
//
// Usage: node scripts/fetch-sar-flood.mjs

import { writeFileSync } from 'node:fs';

const USER = process.env.CDSE_USERNAME;
const PASS = process.env.CDSE_PASSWORD;
const BBOX = '86.0,20.5,94.0,27.0'; // Bangladesh monsoon flood zone
const DATE_FROM = '2024-07-05T00:00:00Z';
const DATE_TO = '2024-07-15T00:00:00Z';

if (!USER || !PASS) {
  console.log(`[setup needed]
Sentinel-1 SAR masks over real floods need a FREE Copernicus Data Space account.

  1. Register (no card, ~1 minute): https://dataspace.copernicus.eu/
  2. export CDSE_USERNAME="you@example.com"
     export CDSE_PASSWORD="..."
  3. re-run: node scripts/fetch-sar-flood.mjs

Everything else in imagInativ runs with zero accounts — this is the only one.`);
  process.exit(0);
}

// 1) keycloak token
const tokenRes = await fetch('https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'password',
    username: USER,
    password: PASS,
    client_id: 'cdse-public',
  }),
});
if (!tokenRes.ok) {
  console.error('CDSE auth failed:', tokenRes.status, await tokenRes.text());
  process.exit(1);
}
const { access_token } = await tokenRes.json();

// 2) search GRD products over the bbox/date window
const catalog = 'https://catalogue.dataspace.copernicus.eu/odata/v1/Products';
const filter = `Collection/Name eq 'SENTINEL-1' and contains(Name,'GRD') and OData.CSC.Intersects(area=geography'SRID=4326;POLYGON((${BBOX.split(',').reduce((acc, v, i, a) => acc + (i % 2 === 0 ? `${a[i]} ${a[i + 1]},` : '').replace(/,$/, '')})))') and ContentDate/Start ge ${DATE_FROM} and ContentDate/Start le ${DATE_TO}`;
const searchUrl = `${catalog}?$filter=${encodeURIComponent(filter)}&$top=10`;
const res = await fetch(searchUrl, { headers: { authorization: `Bearer ${access_token}` } });
const data = await res.json();

const products = (data.value ?? []).map((p) => ({
  id: p.Id,
  name: p.Name,
  date: p.ContentDate?.Start,
  size_mb: Math.round((p.ContentLength ?? 0) / 1e6),
}));

writeFileSync(
  new URL('../public/real/sar-products.json', import.meta.url),
  JSON.stringify({ bbox: BBOX, window: [DATE_FROM, DATE_TO], products }, null, 2)
);
console.log(`found ${products.length} Sentinel-1 GRD products; wrote public/real/sar-products.json`);
console.log('next: download -> calibrate -> Otsu water mask (reuses generator math) -> task JSON');
