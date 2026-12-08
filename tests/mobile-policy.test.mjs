import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {mobileDrawingEnabled,browserMobileDevice,mobileChromeInsets,mobileVisibleCharts} from '../prototype/mobile-policy.js';
import {normalizeInteraction,saveInteraction,readInteraction,INTERACTION_KEY} from '../prototype/interaction-settings.js';

test('native chrome uses compact iOS tab insets and retains Android navigation-bar protection',()=>{
 const safeArea={top:62,bottom:34,left:0,right:0};
 assert.deepEqual(mobileChromeInsets({platform:'ios',safeArea}),{...safeArea,tabBottom:16});
 assert.equal(mobileChromeInsets({platform:'ios',tablet:true,safeArea}).tabBottom,12);
 assert.equal(mobileChromeInsets({platform:'android',safeArea}).tabBottom,34);
 assert.deepEqual(mobileChromeInsets({safeArea:{top:NaN,left:-1,right:Infinity}}),{top:0,right:0,left:0,bottom:0,tabBottom:0});
});
test('mobile drawing defaults follow posture, not ordinary phone landscape',()=>{
 assert.equal(mobileDrawingEnabled('auto',{phone:true,width:932,height:430}),false);
 assert.equal(mobileDrawingEnabled('auto',{tablet:true,width:390,height:1000}),true);
 assert.equal(mobileDrawingEnabled('auto',{foldable:true,expanded:false,width:800,height:900}),false);
 assert.equal(mobileDrawingEnabled('auto',{foldable:true,expanded:true,width:580,height:720}),true);
 assert.equal(mobileDrawingEnabled('auto',{width:800,height:900}),true);
 assert.equal(mobileDrawingEnabled('on',{phone:true}),true);
 assert.equal(mobileDrawingEnabled('off',{tablet:true}),false);
});
test('iPad desktop user agent and old settings remain compatible',()=>{
 const d=browserMobileDevice({navigator:{userAgent:'Macintosh',maxTouchPoints:5},innerWidth:390,innerHeight:1000});assert.equal(d.tablet,true);
 assert.equal(normalizeInteraction({}).mobileDrawing,'auto');
 assert.equal(normalizeInteraction({mobileDrawing:'off'}).mobileDrawing,'off');
 assert.equal(normalizeInteraction({mobileDrawing:'on'}).mobileDrawing,'on');
});

test('iPhone Duo and Android folds enable drawing only when expanded',()=>{assert.equal(mobileDrawingEnabled('auto',{platform:'ios',foldable:true,expanded:false}),false);assert.equal(mobileDrawingEnabled('auto',{platform:'ios',foldable:true,expanded:true}),true);assert.equal(mobileDrawingEnabled('auto',{platform:'android',foldable:true,expanded:false}),false);assert.equal(mobileDrawingEnabled('auto',{platform:'android',foldable:true,expanded:true}),true);});

test('mobile chart capacity caps phones at one and unfolded/tablet at two independently of drawing preference',async()=>{
 const {mobileChartLimit}=await import('../prototype/mobile-policy.js');
 for(const phone of [{phone:true,width:1000,height:600},{foldable:true,expanded:false,tablet:true}])assert.equal(mobileChartLimit(phone),1);
 for(const large of [{tablet:true},{foldable:true,expanded:true}])assert.equal(mobileChartLimit(large),2);
 assert.equal(normalizeInteraction({mobileCharts:4}).mobileCharts,2);
 const prefs=normalizeInteraction({mobileCharts:2,mobileDrawing:'off'});assert.equal(prefs.mobileCharts,2);assert.equal(prefs.mobileDrawing,'off');
});
test('folding hides the second chart without modifying workspace or overlays, focus is constrained',async()=>{
 const {mobileVisibleCharts}=await import('../prototype/mobile-policy.js');const workspace=[{asset:'btc',comparisons:['eth','gold']},{asset:'spx',comparisons:['hsi','sh']},{asset:'dxy'}],saved=structuredClone(workspace);
 assert.deepEqual(mobileVisibleCharts({phone:true},2,workspace.length,1),[0]);
 assert.deepEqual(mobileVisibleCharts({foldable:true,expanded:true},2,workspace.length),[0,1]);
 assert.deepEqual(mobileVisibleCharts({tablet:true},2,workspace.length,1),[1]);
 assert.deepEqual(mobileVisibleCharts({foldable:true,expanded:false},2,workspace.length),[0]);
 assert.deepEqual(workspace,saved);assert.deepEqual(mobileVisibleCharts({tablet:true},2,0),[]);
});
test('mobile fullscreen toggles retain both configurations and can restore automatic layout from manual single',()=>{
 const source=readFileSync(new URL('../prototype/app.js',import.meta.url),'utf8');
 const start=source.indexOf('function toggleFocus(index){'),end=source.indexOf('\nfunction ',start+1);
 const state={workspace:'global',active:0,global:[{assetId:'btc',comparisons:['eth']},{assetId:'gold',comparisons:['spx'],indicators:['rsi']}]};
 const original=structuredClone(state.global);let prefs={mobileCharts:2},device={tablet:true},renders=0;
 const context=vm.createContext({state,focusIndex:null,isMobileViewport:()=>true,mobileChartLimit:d=>d.tablet?2:1,browserMobileDevice:()=>device,readInteraction:()=>prefs,saveInteraction:p=>{prefs=p;},syncMobileMode:()=>renders++,renderCharts:()=>renders++});
 vm.runInContext(source.slice(start,end),context);
 context.toggleFocus(1);assert.equal(context.focusIndex,1);
 context.toggleFocus(1);assert.equal(context.focusIndex,null);
 prefs={mobileCharts:1};context.toggleFocus(0);assert.equal(prefs.mobileCharts,2);
 device={phone:true};context.toggleFocus(0);assert.equal(context.focusIndex,null);
 assert.equal(renders,3);assert.deepEqual(state.global,original);
});
