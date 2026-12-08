import test from 'node:test';
import assert from 'node:assert/strict';
import {capturePaneSizes,restorePaneSizes} from '../prototype/pane-sizes.js';

function fixture(prefix,weights=[3,1,1]){
  const indicators=[{id:prefix+'r1',nativeType:'rsi'},{id:prefix+'r2',nativeType:'rsi'}];
  const panes=[{id:'price',kind:'price',indicators:[],heightWeight:weights[0]},...indicators.map((h,i)=>({id:prefix+'p'+i,kind:'study',indicators:[h],heightWeight:weights[i+1]}))];
  const changes=[];
  return {indicators:()=>indicators,panes:{list:()=>panes,setHeightWeight(id,weight){panes.find(p=>p.id===id).heightWeight=weight;changes.push(id);}},changes};
}
test('pane sizing survives changing instance IDs and preserves duplicate RSI sizes independently',()=>{
  const first=fixture('old',[2.5,2,.5]),saved=capturePaneSizes(first),restored=fixture('new');
  restorePaneSizes(restored,saved);assert.deepEqual(restored.panes.list().map(p=>p.heightWeight),[2.5,2,.5]);
  restored.changes.length=0;restorePaneSizes(restored,saved);assert.equal(restored.changes.length,0,'unchanged sizes must not trigger redraw/save');
});
test('missing and invalid sizes leave defaults; removed studies do not match unrelated panes',()=>{
  const chart=fixture('new');restorePaneSizes(chart,undefined);
  restorePaneSizes(chart,[{price:true,weight:-1},{price:false,indicators:['native:macd:0'],weight:8}]);
  assert.deepEqual(chart.panes.list().map(p=>p.heightWeight),[3,1,1]);assert.equal(chart.changes.length,0);
  assert.deepEqual(capturePaneSizes({indicators:()=>[]}),[]);
});
