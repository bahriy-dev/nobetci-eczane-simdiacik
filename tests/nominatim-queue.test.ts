import {test} from 'node:test';
import assert from 'node:assert/strict';
import {claimNominatimSlot, waitNominatimSlot} from '../lib/nominatim';
import {classifySourceFailure, httpFailure} from '../lib/source-request';
import {konyaPharmacyProvider} from '../lib/providers/konya';

test('a visitor lookup is served while background geocoding keeps the queue busy', async () => {
  claimNominatimSlot();
  // A long background run: every slot would otherwise go to these lookups.
  const background = Array.from({length: 3}, () => waitNominatimSlot(0));
  const started = Date.now();
  await waitNominatimSlot(Date.now() + 5000, {first: true});
  assert.ok(Date.now() - started < 2500, 'the visitor waits at most about one slot');
  await Promise.all(background);
});

test('a visitor lookup that stops waiting leaves the queue without spending a slot', async () => {
  claimNominatimSlot();
  const background = waitNominatimSlot(0);
  await assert.rejects(waitNominatimSlot(Date.now() + 5000, {first: true, signal: AbortSignal.timeout(10)}));
  const started = Date.now();
  await background;
  assert.ok(Date.now() - started < 1500, 'the background lookup takes the next slot');
});

test('upstream HTTP failures keep their status and Retry-After', async () => {
  const limited = httpFailure(new Response('', {status: 429, headers: {'Retry-After': '30'}}));
  assert.equal(limited.kind, 'rate-limited');
  assert.equal(limited.status, 429);
  assert.equal(limited.retryAfter, 30);
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', {status: 503})) as typeof fetch;
  try {
    const failure = await konyaPharmacyProvider.search({lat: 37.87, lng: 32.49, radius: 5, category: 'Eczane', city: 'Konya', query: '', demo: false}).then(
      () => assert.fail('a 503 must not produce a list'),
      classifySourceFailure,
    );
    assert.equal(failure.kind, 'upstream');
    assert.equal(failure.status, 503);
  } finally {
    globalThis.fetch = original;
  }
});
