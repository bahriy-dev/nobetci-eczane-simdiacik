import test from 'node:test';
import assert from 'node:assert/strict';
import {waitNominatimSlot} from '../lib/nominatim';
import {GET as locationGET} from '../app/api/location/route';

const answer=[{display_name:'Çankaya, Ankara',lat:'39.92',lon:'32.86',address:{province:'Ankara',town:'Çankaya'}}];

test('a district pick waits its turn ahead of a busy background queue instead of answering 429',async()=>{
  const original=globalThis.fetch;
  // A restart's located-province warm-up: 30 address lookups waiting, one released every 1.1 s.
  let background=0;
  const drain=new AbortController();
  for(let i=0;i<30;i++)void waitNominatimSlot(0,{signal:drain.signal}).then(()=>{background++;},()=>undefined);
  try{
    globalThis.fetch=(async()=>Response.json(answer)) as typeof fetch;
    await new Promise(resolve=>setTimeout(resolve,50));
    const started=Date.now();
    const response=await locationGET(new Request('https://example.test/api/location?q='+encodeURIComponent('Çankaya, Ankara')));
    assert.equal(response.status,200);
    assert.ok(Date.now()-started<2_500,'answered within about one slot');
    assert.ok(background<=2,'the pick did not wait for the background lookups');
  }finally{drain.abort();globalThis.fetch=original;}
});

test('a single interactive lookup goes before the lookups of a running search',async()=>{
  const order:string[]=[];
  const drain=new AbortController();
  const search=Array.from({length:3},(_,i)=>waitNominatimSlot(Date.now()+9_000,{signal:drain.signal}).then(()=>{order.push('search'+i);},()=>undefined));
  const pick=waitNominatimSlot(Date.now()+4_000,{first:true}).then(()=>{order.push('pick');});
  await pick;drain.abort();await Promise.all(search);
  assert.ok(order.indexOf('pick')<=1,`pick served by the second slot at the latest: ${order.join(',')}`);
});

test('a lookup that stops waiting leaves the queue and spends no slot',async()=>{
  const gone=new AbortController();
  const left=waitNominatimSlot(0,{signal:gone.signal});
  gone.abort(new Error('gave up'));
  await assert.rejects(left,/gave up/);
  const aborted=new AbortController();aborted.abort(new Error('already'));
  await assert.rejects(waitNominatimSlot(0,{signal:aborted.signal}),/already/);
  // The queue still serves the next one.
  await waitNominatimSlot(Date.now()+5_000);
});
