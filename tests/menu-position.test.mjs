import test from 'node:test';
import assert from 'node:assert/strict';
import {positionAnchoredMenu} from '../prototype/menu-position.js';
test('bottom toolbar opens upward within the phone viewport',()=>{
  const anchor={left:190,right:230,top:750,bottom:790};
  const p=positionAnchoredMenu(anchor,{left:0,top:0,width:390,height:844});
  assert.equal(p.top+p.height,anchor.top-5);
  assert.ok(p.left+p.width<=382);assert.equal(p.height,420);
});
test('desktop top toolbar opens downward',()=>{
  const p=positionAnchoredMenu({left:300,right:340,top:20,bottom:50},{left:0,top:0,width:1200,height:800});
  assert.equal(p.top,55);assert.equal(p.height,420);
});
test('short landscape and keyboard viewport constrain menu without a minimum overflow',()=>{
  for(const viewport of [{left:0,top:0,width:844,height:250},{left:20,top:100,width:300,height:180}]){
    const p=positionAnchoredMenu({left:290,right:330,top:190,bottom:230},viewport);
    assert.ok(p.top>=viewport.top+8);assert.ok(p.top+p.height<=viewport.top+viewport.height-8);
    assert.ok(p.left>=viewport.left+8);assert.ok(p.left+p.width<=viewport.left+viewport.width-8);
  }
});
