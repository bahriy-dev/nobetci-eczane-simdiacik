import test from 'node:test';
import assert from 'node:assert/strict';
import {nextRefusalWindow, refusalDetail} from '../lib/providers/chamber-pages';

// Turkey time is UTC+3 all year.
const tr = (day: string, time: string) => Date.parse(`${day}T${time}:00+03:00`);

test('a refusing site is asked again at the next fixed window, at least an hour later', () => {
  assert.equal(nextRefusalWindow(tr('2026-12-11', '03:00')), tr('2026-12-11', '09:15'));
  assert.equal(nextRefusalWindow(tr('2026-12-11', '08:30')), tr('2026-12-11', '18:15'));
  assert.equal(nextRefusalWindow(tr('2026-12-11', '09:20')), tr('2026-12-11', '18:15'));
  assert.equal(nextRefusalWindow(tr('2026-12-11', '17:00')), tr('2026-12-11', '18:15'));
  assert.equal(nextRefusalWindow(tr('2026-12-11', '17:30')), tr('2026-12-12', '09:15'));
  assert.equal(nextRefusalWindow(tr('2026-12-11', '23:50')), tr('2026-12-12', '09:15'));
  // The year turns over in Turkey time, not UTC.
  assert.equal(nextRefusalWindow(tr('2026-12-31', '22:30')), tr('2027-01-01', '09:15'));
});

test('a refusing site is asked at most twice a day', () => {
  let at = tr('2026-12-11', '00:35');
  const asks: number[] = [];
  for (;;) {
    at = nextRefusalWindow(at);
    if (at >= tr('2026-12-14', '00:35')) break;
    asks.push(at);
  }
  assert.equal(asks.length, 6);
});

test('a refusal is described by what the answer says about itself', () => {
  assert.equal(
    refusalDetail(new Headers({server: 'cloudflare', 'cf-ray': '8f00'}), '<html><head><title>Attention Required! | Cloudflare</title></head></html>'),
    'server=cloudflare filter=Cloudflare title=Attention Required! Cloudflare',
  );
  assert.equal(
    refusalDetail(new Headers({server: 'LiteSpeed', 'retry-after': '3600'}), '<h1>403 Forbidden</h1><p>Access denied.</p>'),
    'server=LiteSpeed retry-after=3600 text=403 Forbidden Access denied.',
  );
  assert.equal(refusalDetail(new Headers(), ''), 'no identifying headers');
  // Nothing from the body that looks like markup or a link survives.
  const text = refusalDetail(new Headers(), '<title>Blocked <script>x</script> https://evil.example/?a=b</title>');
  assert.match(text, /^title=Blocked /u);
  assert.doesNotMatch(text.slice('title='.length), /[<>/=]/u);
});

test('a refused page logs what the site said once and is not asked again before the next window', async () => {
  const {searchChamberPage} = await import('../lib/providers/chamber-pages');
  const {getTelemetrySnapshot, resetTelemetryForTests} = await import('../lib/logger');
  resetTelemetryForTests();
  const original = globalThis.fetch;
  const asked: {host: string; accept: string | null; agent: string | null}[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname.includes('turkiyeapi')) return Response.json({}, {status: 500});
    const headers = new Headers(init?.headers);
    asked.push({host: url.host, accept: headers.get('accept'), agent: headers.get('user-agent')});
    return new Response('<title>403 Forbidden</title>', {status: 403, headers: {server: 'nginx'}});
  }) as typeof fetch;
  try {
    const params = {city: 'Siirt', lat: 37.93, lng: 41.94, radius: 2000, category: 'Eczane', query: '', demo: false};
    await assert.rejects(() => searchChamberPage(params));
    await assert.rejects(() => searchChamberPage(params));
  } finally {
    globalThis.fetch = original;
  }
  const siirt = asked.filter((row) => row.host === 'siirteo.org.tr');
  assert.equal(siirt.length, 1);
  assert.match(siirt[0].agent ?? '', /SimdiAcik\/1\.0; \+https:\/\/simdiacik\.com/);
  assert.match(siirt[0].accept ?? '', /^text\/html/);
  const refusals = getTelemetrySnapshot().recentEvents.filter((event) => event.event === 'chamber_refusal');
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].provider, 'siirteo.org.tr');
  assert.equal(refusals[0].detail, 'server=nginx title=403 Forbidden');
});
