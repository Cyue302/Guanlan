// Runs in the page against an isolated fixture chart. Never edits user records.
export async function checkDrawingTextures(){
 const {ChartSurface}=await import('/vela-adapter.js');
 const host=document.createElement('div');Object.assign(host.style,{position:'fixed',left:'-10000px',top:'0',width:'796.19px',height:'515.43px'});document.body.append(host);
 const bars=Array.from({length:1500},(_,i)=>({time:1700000000+i*3600,open:100+Math.sin(i/20)*5,close:101+Math.sin(i/20)*5,high:103+Math.sin(i/20)*5,low:98+Math.sin(i/20)*5,volume:100}));
 const c=new ChartSurface(host,{asset:{id:'render-fixture',symbol:'RENDER'},bars,timeframe:'1h',nativeToolbar:false});
 const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 let backend,cache;const rows=[];
 try{
  await c.ready();await frame();const r=c.chart.renderer.renderer;backend=r.backend;cache=r.userDrawings.sliceCache;
  if(backend.kind!=='webgl2')throw Error('WebGL2 required for texture regression');
  const fib=c.chart.drawings.add('fibretracement',{zIndex:-1,anchors:[{time:bars[1100].time*1000,price:108},{time:bars[1400].time*1000,price:96}]});
  const line=c.chart.drawings.add('trendline',{zIndex:-1,anchors:[{time:bars[1050].time*1000,price:110},{time:bars[1450].time*1000,price:106}]});
  if(!fib||!line)throw Error('Drawing fixture unavailable');
  for(let n=0;n<24;n++){
   if(n%6===0){host.style.width=n%12===0?'796.19px':'430.1px';c.resize();}
   r.applyViewport({barSpacing:1.6+n%5*.04,rightOffset:-20+n%7});
   c.chart.drawings.update(fib.id,{anchors:[{time:bars[1100+n%10].time*1000,price:108-n%5*.2},{time:bars[1400].time*1000,price:96+n%4*.1}]});
   await frame();const start=performance.now();r.paintData();const paintMs=performance.now()-start;
   const gl=backend.gl,slices=[...r.scene.drawingSlices.values()].flat();if(!slices.length)throw Error('Interleaved drawings missing');
   let mismatch=0,nonempty=0;
   for(const {canvas} of slices){
    const ctx=canvas.getContext('2d'),cpu=[true,'true'].includes(ctx.getContextAttributes().willReadFrequently);
    if(/Android/i.test(navigator.userAgent)&&cpu!==true)throw Error('Android drawing slice is not CPU backed');
    if(!/Android/i.test(navigator.userAgent)&&cpu===true)throw Error('Non-Android canvas configuration changed');
    const w=canvas.width,h=canvas.height,expected=ctx.getImageData(0,0,w,h).data;
    const old=gl.getParameter(gl.FRAMEBUFFER_BINDING),fbo=gl.createFramebuffer();const actual=new Uint8Array(w*h*4);
    try{gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,backend.sliceTex.get(canvas),0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Texture framebuffer incomplete');gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,actual);}finally{gl.bindFramebuffer(gl.FRAMEBUFFER,old);gl.deleteFramebuffer(fbo);}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const i=(y*w+x)*4,j=((h-1-y)*w+x)*4,a=expected[i+3];if(a)nonempty++;
     let bad=Math.abs(actual[j+3]-a)>2;for(let k=0;k<3;k++)if(Math.abs(actual[j+k]-Math.round(expected[i+k]*a/255))>3)bad=true;if(bad)mismatch++;
    }
   }
   const error=gl.getError();rows.push({frame:n,paintMs,mismatch,nonempty,error});
   if(mismatch||!nonempty||error)throw Error('Texture mismatch: '+JSON.stringify(rows.at(-1)));
  }
  c.chart.drawings.removeMany([fib.id,line.id]);r.paintData();if(cache.size||backend.sliceTex.size)throw Error('Drawing textures retained after deletion');
 }finally{c.destroy();host.remove();}
 if(cache.size||backend.sliceTex.size)throw Error('Drawing resources retained after destroy');
 return {passed:true,frames:rows.length,dpr:devicePixelRatio,resourcesReleased:true,rows};
}
