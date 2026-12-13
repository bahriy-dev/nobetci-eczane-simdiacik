import test from 'node:test';
import assert from 'node:assert/strict';
import {createDutyCache} from '../lib/city-duty';
import type {PlacesResult} from '../lib/places';

const list=(verifiedUntil:number,id='a'):PlacesResult=>({source:'Test',fetchedAt:new Date(0).toISOString(),
  places:[{id,name:'ECZANE',category:'Eczane',lat:39.9,lng:32.8,address:'Kızılay · Çankaya',status:'unknown',allDay:false,duty:true,distance:1,verifiedUntil:new Date(verifiedUntil).toISOString()}]} as PlacesResult);
const empty=():PlacesResult=>({source:'Test',fetchedAt:new Date(0).toISOString(),places:[]} as PlacesResult);

test('guide pages share one province read for a minute instead of refetching per view',async()=>{
  let clock=1_000_000,calls=0;
  const duty=createDutyCache(async()=>{calls++;return list(clock+300_000,'v'+calls);},{now:()=>clock});
  const first=await duty('Ankara');
  for(let i=0;i<25;i++)assert.equal(await duty('ankara'),first);
  assert.equal(calls,1);
  clock+=60_001;
  assert.equal((await duty('Ankara'))?.places[0].id,'v2');
  assert.equal(calls,2);
});

test('concurrent views wait for the same read',async()=>{
  let calls=0,release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const duty=createDutyCache(async()=>{calls++;await gate;return list(Date.now()+300_000);});
  const views=Array.from({length:10},()=>duty('Kayseri'));
  release();
  const results=await Promise.all(views);
  assert.equal(calls,1);
  assert.ok(results.every(result=>result===results[0]));
});

test('a list is never kept past its own verifiedUntil',async()=>{
  let clock=5_000_000,calls=0;
  const duty=createDutyCache(async()=>{calls++;return list(clock+10_000);},{now:()=>clock});
  await duty('Samsun');clock+=9_000;await duty('Samsun');
  assert.equal(calls,1);
  clock+=1_001;await duty('Samsun');
  assert.equal(calls,2);
});

test('failures, null and empty answers are not kept: the next view asks again',async()=>{
  let calls=0;
  const duty=createDutyCache(async()=>{
    calls++;
    if(calls===1)throw new Error('kaynak yanıt vermedi');
    if(calls===2)return null;
    if(calls===3)return empty();
    return list(Date.now()+300_000);
  });
  assert.equal(await duty('İzmir'),null);
  assert.equal(await duty('İzmir'),null);
  assert.deepEqual((await duty('İzmir'))?.places,[]);
  assert.ok(await duty('İzmir'));
  assert.equal(calls,4);
});

test('unsupported coverage results are not cached',async()=>{
  let calls=0;
  const duty=createDutyCache(async()=>{
    calls++;
    const result=list(Date.now()+300_000);
    return calls===1 ? {...result,coverageStatus:'unsupported'} : result;
  });
  const first=await duty('Ankara');
  assert.equal(first?.coverageStatus,'unsupported');
  const second=await duty('Ankara');
  assert.notEqual(second,first);
  assert.equal(calls,2);
});

test('the cache stays bounded',async()=>{
  let calls=0;
  const duty=createDutyCache(async name=>{calls++;return list(Date.now()+300_000,name);},{maxEntries:2});
  await duty('A');await duty('B');await duty('C');
  await duty('A');
  assert.equal(calls,4);
});
