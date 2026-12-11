import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pharmacyProvider} from '../lib/providers/pharmacies';
import {searchChamberPage} from '../lib/providers/chamber-pages';

const params=(city:string,lat:number,lng:number)=>({city,lat,lng,radius:2000,category:'Eczane',query:'',demo:false});
const isEczaneApi=(url:string)=>new URL(url).hostname==='eczaneapi.com';
const day=(ms:number)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul'}).format(ms);
const runningDay=()=>day(Date.now()-9*3_600_000);
const row=(id:number,date:string,slug:string,lat:number,lng:number)=>({id,name:`ECZANE ${id}`,address:'Merkez Mah. No:1',phone:'0216 111 22 33',
  location:{latitude:lat,longitude:lng},city:{name:slug,slug},district:{name:'Merkez'},duty:{date:`${date}T00:00:00.000Z`}});

async function withEnv(env:Record<string,string|undefined>,fetcher:typeof fetch,body:()=>Promise<void>){
  const original=globalThis.fetch,saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    for(const [k,v] of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    globalThis.fetch=fetcher;
    await body();
  }finally{
    globalThis.fetch=original;
    for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
}

test("yesterday's stored answer already holds today's list, so no request is sent",async()=>{
  const dir=mkdtempSync(join(tmpdir(),'eczaneapi-quota-'));
  const turnoverDay=day(Date.now()-30*60_000);
  const yesterday=new Date(Date.parse(turnoverDay+'T12:00:00Z')-86_400_000).toISOString().slice(0,10);
  writeFileSync(join(dir,'istanbul.json'),JSON.stringify({day:yesterday,rows:{success:true,data:{pharmacies:[row(1,runningDay(),'istanbul',41,29)]}}}));
  let calls=0;
  await withEnv({ECZANEAPI_KEY:'test-key',ECZANELER_API_KEY:undefined,ECZANEAPI_CACHE_DIR:dir,ECZANEAPI_PROVINCES:undefined},
    (async(input:RequestInfo|URL)=>{if(isEczaneApi(String(input)))calls++;return new Response('Forbidden',{status:403});}) as typeof fetch,
    async()=>{
      const result=await pharmacyProvider.search(params('İstanbul',41.01,28.98));
      assert.equal(result.source,'EczaneAPI');
      assert.equal(result.places.length,1);
      assert.equal(calls,0);
    });
});

test('one 429 (monthly quota used up) pauses every province, and the pause is kept on disk',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'eczaneapi-quota-'));
  const asked:string[]=[];
  await withEnv({ECZANEAPI_KEY:'test-key',ECZANELER_API_KEY:undefined,ECZANEAPI_CACHE_DIR:dir,ECZANEAPI_PROVINCES:'yalova,amasya,kilis'},
    (async(input:RequestInfo|URL)=>{const url=String(input);
      if(isEczaneApi(url)){asked.push(new URL(url).searchParams.get('city')!);return new Response('{"success":false}',{status:429});}
      if(url.includes('turkiyeapi'))return Response.json({},{status:500});
      return new Response('Forbidden',{status:403});}) as typeof fetch,
    async()=>{
      for(const [city,lat,lng] of [['Yalova',40.65,29.27],['Amasya',40.65,35.83],['Kilis',36.72,37.12]] as const)
        await pharmacyProvider.search(params(city,lat,lng)).catch(()=>undefined);
      assert.deepEqual(asked,['yalova']);
      const saved=JSON.parse(readFileSync(join(dir,'_quota.json'),'utf8')) as {pausedUntil:number;used:number};
      assert.ok(saved.pausedUntil>Date.now()+5*3_600_000);
      assert.equal(saved.used,1);
    });
});

test('ECZANEAPI_DAILY_LIMIT stops requests for the rest of the day',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'eczaneapi-quota-'));
  const asked:string[]=[];
  await withEnv({ECZANEAPI_KEY:'test-key',ECZANELER_API_KEY:undefined,ECZANEAPI_CACHE_DIR:dir,ECZANEAPI_PROVINCES:'*',ECZANEAPI_DAILY_LIMIT:'1'},
    (async(input:RequestInfo|URL)=>{const url=String(input);
      if(isEczaneApi(url)){const city=new URL(url).searchParams.get('city')!;asked.push(city);
        return Response.json({success:true,data:{pharmacies:[row(asked.length,runningDay(),city,city==='rize'?41.02:40.97,city==='rize'?40.52:42.6)]}});}
      if(url.includes('turkiyeapi'))return Response.json({},{status:500});
      return new Response('Forbidden',{status:403});}) as typeof fetch,
    async()=>{
      assert.equal((await pharmacyProvider.search(params('Rize',41.02,40.52))).source,'EczaneAPI');
      await pharmacyProvider.search(params('Artvin',41.18,41.82)).catch(()=>undefined);
      assert.deepEqual(asked,['rize']);
      assert.ok(existsSync(join(dir,'rize.json')));
    });
});

test('a site that refuses one page is left alone by host, so its other pages are not asked',async()=>{
  const hosts:string[]=[];
  await withEnv({ECZANEAPI_KEY:undefined,ECZANELER_API_KEY:undefined},
    (async(input:RequestInfo|URL)=>{const url=String(input);
      if(url.includes('turkiyeapi'))return Response.json({},{status:500});
      hosts.push(new URL(url).host);return new Response('Forbidden',{status:403});}) as typeof fetch,
    async()=>{
      await assert.rejects(()=>searchChamberPage(params('Ordu',40.98,37.88)));
      const first=hosts.filter(h=>h==='ordu.eczanesistemi.net').length;
      assert.ok(first>=1&&first<=3,`Ordu district lists asked ${first} times`);
      await assert.rejects(()=>searchChamberPage(params('Ordu',40.98,37.88)));
      // Erzurum's page for Kars shares the host of the one for Erzurum.
      await assert.rejects(()=>searchChamberPage(params('Erzurum',39.9,41.27)));
      await assert.rejects(()=>searchChamberPage(params('Kars',40.6,43.1)));
      assert.equal(hosts.filter(h=>h==='ordu.eczanesistemi.net').length,first);
      assert.equal(hosts.filter(h=>h==='www.erzurumeo.org.tr').length,1);
    });
});
