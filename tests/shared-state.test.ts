import assert from 'node:assert/strict';
import test from 'node:test';

// Next.js gives the instrumentation hook and each route bundle its own copy of a module. A second
// import with a different query string gives a second copy here too.
const secondCopy = (path: string) => import(new URL(`${path}?copy=route`, import.meta.url).href);

test('two copies of a module see the same shared state', async () => {
  const {sharedState} = await import('../lib/shared-state');
  const other = await secondCopy('../lib/shared-state.ts');
  assert.notEqual(other.sharedState, sharedState, 'the test must load a separate copy');
  const first = sharedState('test.paused', () => new Map<string, number>());
  first.set('example.org', 1);
  assert.equal(other.sharedState('test.paused', () => new Map()).get('example.org'), 1);
});

test('a site refused by the prefetch copy is not asked again by the status-page copy', async () => {
  const prefetchCopy = await import('../lib/providers/chamber-pages');
  const routeCopy = await secondCopy('../lib/providers/chamber-pages.ts');
  assert.notEqual(routeCopy.searchChamberPage, prefetchCopy.searchChamberPage);
  const original = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname.includes('turkiyeapi')) return Response.json({}, {status: 500});
    asked.push(url.host);
    return new Response('<title>403 Forbidden</title>', {status: 403, headers: {server: 'nginx'}});
  }) as typeof fetch;
  try {
    const params = {city: 'Bitlis', lat: 38.4, lng: 42.11, radius: 2000, category: 'Eczane', query: '', demo: false};
    await prefetchCopy.searchChamberPage(params).catch(() => undefined);
    await routeCopy.searchChamberPage(params).catch(() => undefined);
    assert.equal(asked.length, 1, `asked ${asked.join(', ')}`);
  } finally {
    globalThis.fetch = original;
  }
});

test('two copies share one Nominatim slot', async () => {
  const one = await import('../lib/nominatim');
  const two = await secondCopy('../lib/nominatim.ts');
  assert.notEqual(two.claimNominatimSlot, one.claimNominatimSlot);
  assert.equal(one.claimNominatimSlot(), true);
  assert.equal(two.claimNominatimSlot(), false);
});
