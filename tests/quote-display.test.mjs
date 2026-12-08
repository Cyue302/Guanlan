import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {quoteChange} from '../prototype/quote-change.js';
import {sortWatchItems} from '../prototype/watch-sort.js';
const source=readFileSync(new URL('../prototype/app.js',import.meta.url),'utf8');
function setup(){
 const snapshots=new Map();let mode='source';
 const context=vm.createContext({quoteChange,readInteraction:()=>({changeBasis:mode}),getSnapshot:(id,tf,provider)=>snapshots.get(`${id}:${provider}`)});
 for(const name of ['dailySnapshot','displayQuote','watchSortValue']){
   const start=source.indexOf(`function ${name}(`),end=source.indexOf('\nfunction ',start+1);
   vm.runInContext(source.slice(start,end),context);
 }
 return {context,snapshots,setMode:value=>mode=value};
}
const time=Date.UTC(2026,11,7)/1000;
const asset=(id,price,change)=>({id,price,change,quoteChange:price*change/(100+change),quoteTime:time+300,quoteProvider:'binance',quoteSymbol:id});
const daily=(id,previous)=>({source:{id:'binance',symbol:id},bars:[{time:time-86400,close:previous},{time,close:previous+1}]});
test('actual watchlist sorting follows the selected basis including switching back',()=>{
 const {context,snapshots,setMode}=setup(),a=asset('A',110,50),b=asset('B',150,1);
 snapshots.set('A:binance',daily('A',100));snapshots.set('B:binance',daily('B',100));
 const order=()=>sortWatchItems([a,b],{key:'change',dir:'desc'},context.watchSortValue).map(x=>x.id);
 assert.deepEqual(order(),['A','B']);setMode('day');assert.deepEqual(order(),['B','A']);
 const value=context.displayQuote(a);assert.equal(value.percent,10);assert.equal(value.change,10);assert.equal(value.price,110);
 setMode('source');assert.deepEqual(order(),['A','B']);assert.equal(context.displayQuote(a).percent,50);
});
test('chart and detail use their own quote, not the latest asset price from another source',()=>{
 const {context,snapshots,setMode}=setup(),a=asset('A',950,50);setMode('day');
 const s={source:{id:'yahoo',symbol:'AUSD'},quote:{provider:'yahoo',price:200,time:time+300,change:5,changePercent:2.5}};
 snapshots.set('A:yahoo',{source:s.source,bars:[{time:time-86400,close:190},{time,close:200}]});
 assert.equal(context.displayQuote(a,s).price,200);assert.equal(context.displayQuote(a,s).change,10);
 snapshots.set('A:yahoo',daily('A',100));assert.equal(context.displayQuote(a,s).percent,null,'foreign source is never a fallback');
});
test('watchlist missing percentages have a visible neutral placeholder on live refresh',()=>{
 const context=vm.createContext({});
 vm.runInContext(source.match(/^const tone = .*$/m)[0],context);
 const start=source.indexOf('function tvWatchChange('),end=source.indexOf('\n',start);
 vm.runInContext(source.slice(start,end),context);
 for(const value of ['null','undefined','NaN']){
  assert.equal(vm.runInContext(`tone(${value})`,context),'');
  assert.equal(vm.runInContext(`tvWatchChange(${value})`,context),'—');
 }
 assert.equal(vm.runInContext('tone(0)',context),'positive');
 assert.equal(vm.runInContext('tvWatchChange(0)',context),'0.00%');
 assert.equal(vm.runInContext('tvWatchChange(-1.021)',context),'-1.02%');
});
