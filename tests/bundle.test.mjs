import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('shipped browser bundle shares one registry containing all 110 researched tool IDs plus generated news annotations',()=>{
  const context=vm.createContext({console,setTimeout,clearTimeout});
  vm.runInContext(fs.readFileSync('prototype/vendor/vela.global.min.js','utf8'),context);
  vm.runInContext(fs.readFileSync('prototype/vendor/vela-zh-cn.js','utf8'),context);
  assert.equal(typeof context.Vela.VelaWorkspace,'function');
  assert.equal(typeof context.VelaContent.installContentTools,'function');
  assert.equal(typeof context.VelaAnalysis.installAnalysisData,'function');
  const registered=Array.from(context.Vela.drawingTypes(),t=>t.type);
  const researched=JSON.parse(fs.readFileSync('docs/dmcharts-drawing-catalog.json','utf8'));
  const expected=[...new Set([...researched.dmTools,...researched.coreTools].map(tool=>tool.type)),'airange','ainews'];
  assert.equal(expected.length,111);
  assert.equal(registered.length,111,'registrations must not contain duplicated IDs');
  assert.deepEqual(registered.sort(),expected.sort(),'no researched tool may be silently omitted or replaced by a differently named tool');
  assert.equal(context.VelaExtras.catalog.length,31);
  assert.equal(context.VelaExtras.remaining.length,0);
  for(const tool of context.VelaExtras.catalog)assert.ok(registered.includes(tool.type),tool.type);
  for(const type of registered){
    const drawing=context.Vela.createDrawing(type,{id:type,paneId:'price',anchors:[]});
    assert.ok(drawing,`${type} must instantiate in the same registry used by the workspace`);
    const saved=drawing.serialize();
    assert.equal(saved.type,type);
    assert.equal(saved.id,type);
    const restored=context.Vela.createDrawing(type,saved);
    assert.equal(restored.serialize().type,type);
  }
});
test('single-file artifact embeds UI assets and clearly requires the local gateway for real data',()=>{
  const html=fs.readFileSync('Guanlan.html','utf8');
  assert.doesNotMatch(html,/<script[^>]+src=|<link[^>]+rel="stylesheet"/);
  assert.match(html,/id="vela-license"/);assert.match(html,/id="vela-notice"/);
  assert.match(html,/href="https:\/\/velacharts.dev"/);
  assert.match(html,/\/api\/market\/bars/);
  const text=html.replace(/\\u([0-9a-f]{4})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  assert.ok(text.includes('真实行情需要本机服务'),'the embedded app must explain the file:// gateway limitation');
  assert.match(html,/127\.0\.0\.1:4173/);
  assert.doesNotMatch(html,/同一视野，观察市场分歧|价格不同，走势可以对话|把行情，连成洞见/);
});
