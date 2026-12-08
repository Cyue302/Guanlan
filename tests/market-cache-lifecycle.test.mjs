import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreMarketCache,invalidateMarketData,fetchBars,getSnapshot,setActiveMarketKeys,marketKey,closeMarketRequests} from '../prototype/data.js';
test('cache restores only requested series, bounds memory, pins visible charts and retains evicted history offline',async t=>{
 invalidateMarketData();const disk=new Map(),reads=[];let online=true;
 const store={all(){throw Error('must not decrypt every saved market at startup');},read:async(_name,key)=>{reads.push(key);return disk.get(key);},write:async changes=>{for(const c of changes)disk.set(c.key,structuredClone(c.value));}};
 await restoreMarketCache(store);assert.equal(reads.length,0);
 t.mock.method(globalThis,'fetch',async url=>{if(!online)throw Error('offline');const asset=new URL(url,'http://test').searchParams.get('asset');return Response.json({ok:true,source:{id:'test',symbol:asset},bars:[{time:1700000000,open:1,high:2,low:1,close:2}],receivedAt:Date.now()});});
 setActiveMarketKeys([marketKey('visible','1h','auto')]);await fetchBars('visible','1h');
 for(let i=0;i<70;i++)await fetchBars('history-'+i,'1h');
 assert(getSnapshot('visible','1h'));assert.equal(getSnapshot('history-0','1h'),undefined);assert(disk.has(marketKey('history-0','1h','auto')));assert.equal([...Array(70).keys()].filter(i=>getSnapshot('history-'+i,'1h')).length,63);
 online=false;await assert.rejects(fetchBars('history-0','1h'),/offline/);assert.equal(getSnapshot('history-0','1h').bars.length,1);assert.equal(getSnapshot('history-0','1h').stale,true);await closeMarketRequests();setActiveMarketKeys([]);await restoreMarketCache(null);invalidateMarketData();
});
