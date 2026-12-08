import test from 'node:test';
import assert from 'node:assert/strict';
import {ThemeController,THEME_STORAGE_KEY,normalizeTheme,getChartTheme,getThemeSnapshot} from '../prototype/theme.js';

function harness(value){
  const values=new Map(value?[[THEME_STORAGE_KEY,JSON.stringify(value)]]:[]),style=new Map();let listener;
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const media={matches:false,addEventListener:(_,fn)=>{listener=fn;},removeEventListener:()=>{listener=null;}};
  const root={dataset:{},style:{setProperty:(k,v)=>style.set(k,v)}};let changes=0;
  const controller=new ThemeController({storage,media,root,onChange:()=>changes++});
  return {controller,storage,root,style,system(dark){media.matches=dark;listener?.();},get changes(){return changes;}};
}
test('menu toggle changes the resolved theme, preserves palettes and persists across reload',()=>{
  const h=harness({mode:'system',colors:{light:{accent:'#123456'},dark:{accent:'#abcdef'}}});
  h.system(true);assert.equal(h.root.dataset.theme,'dark');
  assert.equal(h.controller.toggle(),true);assert.equal(h.root.dataset.theme,'light');
  assert.equal(h.controller.settings.colors.dark.accent,'#abcdef');
  assert.equal(h.style.get('--mint'),'#123456');
  assert.equal(JSON.parse(h.storage.getItem(THEME_STORAGE_KEY)).mode,'light');
  h.system(true);assert.equal(h.root.dataset.theme,'light');
  h.controller.toggle();assert.equal(h.root.dataset.theme,'dark');
  h.controller.destroy();
});
test('system follows OS changes without rewriting the selected mode, custom palettes survive restart',()=>{
  const h=harness({mode:'system',colors:{light:{accent:'#123456'},dark:{background:'#040a12',up:'#99aaff'}}});
  assert.equal(h.root.dataset.theme,'light');assert.equal(h.style.get('--mint'),'#123456');
  h.system(true);assert.equal(h.root.dataset.theme,'dark');assert.equal(getChartTheme().background,'#040a12');assert.equal(getChartTheme().upColor,'#99aaff');
  assert.equal(h.controller.save(h.controller.settings),true);h.controller.destroy();
  const restarted=new ThemeController({storage:h.storage,root:h.root,media:{matches:true}});
  assert.equal(restarted.settings.mode,'system');assert.equal(getChartTheme().background,'#040a12');restarted.destroy();
});
test('explicit modes ignore system events and a save failure never reports persistence',()=>{
  const h=harness({mode:'dark'});const before=h.changes;h.system(false);assert.equal(h.changes,before);
  h.controller.storage={setItem(){throw Error('quota');}};
  assert.equal(h.controller.save({mode:'light'}),false);assert.equal(h.root.dataset.theme,'light');assert.equal(getThemeSnapshot().mode,'light');h.controller.destroy();
});
test('invalid stored colors cannot inject CSS or remove required palette values',()=>{
  const result=normalizeTheme({mode:'bad',colors:{dark:{background:'red;display:none',accent:'#112233',up:null}}});
  assert.equal(result.mode,'dark');assert.equal(result.colors.dark.accent,'#112233');assert.equal(result.colors.dark.background,'#131722');assert.equal(result.colors.dark.up,'#089981');
});
