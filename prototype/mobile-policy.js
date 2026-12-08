// Native hosts may provide explicit tablet/fold posture; web falls back to geometry.
export function mobileDrawingEnabled(preference='auto',device={}){
  if(preference==='on')return true;
  if(preference==='off')return false;
  if(device.foldable===true)return device.expanded===true;
  if(device.tablet===true)return true;
  if(device.phone===true)return false;
  return Math.min(Number(device.width)||0,Number(device.height)||0)>=600;
}
export function browserMobileDevice(win=globalThis){
  if(win.GuanlanMobile?.profile)return {...win.GuanlanMobile.profile,width:win.innerWidth,height:win.innerHeight};
  const nav=win.navigator||{},ua=nav.userAgent||'';
  const tablet=/iPad/i.test(ua)||/Macintosh/i.test(ua)&&nav.maxTouchPoints>1;
  return {tablet,phone:/iPhone|iPod/i.test(ua),width:win.innerWidth,height:win.innerHeight};
}

// Chart capacity follows device posture, independently of the drawing toggle.
export function mobileChartLimit(device={}){
  return mobileDrawingEnabled('auto',device)?2:1;
}

export function mobileVisibleCharts(device,desired=2,available=4,focus=null){
 const count=Math.min(available,desired===2?2:1,mobileChartLimit(device));
 return Number.isInteger(focus)&&focus>=0&&focus<count?[focus]:Array.from({length:count},(_,i)=>i);
}

// The home gesture area stays below the buttons; a floating status capsule must
// not reserve an empty column throughout the whole application.
export function mobileChromeInsets(device={}){
 const safe=device.safeArea||{},edge=name=>Number.isFinite(Number(safe[name]))?Math.max(0,Number(safe[name])):0;
 return {top:edge('top'),right:edge('right'),left:edge('left'),bottom:edge('bottom'),
   tabBottom:device.platform==='ios'?Math.min(edge('bottom'),device.tablet?12:16):edge('bottom')};
}
