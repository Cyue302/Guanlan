// Native selects keep their form values but are never focused or clicked. A real
// button opens one themed popover, so repeated taps cannot open the iOS picker.
export function installMobileSelects(doc=document){
 if(!globalThis.HTMLElement?.prototype.showPopover)return ()=>{};
 const life=new AbortController(),records=new Map(),roots=new Map();let opened=null,queued=false,closed=false;
 const close=(restore=false)=>{if(!opened)return;const {record,popup,events}=opened;opened=null;events.abort();popup.remove();record.button.setAttribute('aria-expanded','false');if(restore&&record.button.isConnected)record.button.focus({preventScroll:true});};
 function refresh(record){
  const {select,button}=record,selected=select.selectedOptions[0],label=selected?.textContent||'选择';
  if(button.firstChild.textContent!==label)button.firstChild.textContent=label;
  if(button.disabled!==select.disabled)button.disabled=select.disabled;if(button.hidden!==select.hidden)button.hidden=select.hidden;
 }
 function show(record){
  if(opened?.record===record){close(true);return;}close();const {select,button}=record;
  const popup=doc.createElement('div'),events=new AbortController();popup.popover='manual';popup.id=button.getAttribute('aria-controls');popup.setAttribute('role','listbox');popup.setAttribute('aria-label',button.getAttribute('aria-label')||'选择');
  Object.assign(popup.style,{position:'fixed',inset:'auto',margin:'0',padding:'5px',boxSizing:'border-box',border:'1px solid var(--line,#344454)',borderRadius:'10px',background:'var(--surface,#19222e)',color:'var(--text,#e5eaf0)',boxShadow:'0 8px 28px #0005',overflow:'hidden',overscrollBehavior:'none',font:'15px/1.5 -apple-system,system-ui,sans-serif'});
  const list=doc.createElement('div');Object.assign(list.style,{overflowY:'auto',overflowX:'hidden',overscrollBehavior:'none',touchAction:'pan-y',webkitOverflowScrolling:'touch'});popup.append(list);
  const buttons=[];
  for(const option of [...select.options].filter(o=>!o.hidden)){
   const b=doc.createElement('button');b.type='button';b.setAttribute('role','option');b.setAttribute('aria-selected',String(option.selected));b.disabled=option.disabled||option.parentElement?.disabled===true;b.textContent=(option.selected?'✓  ':'　 ')+option.textContent;
   Object.assign(b.style,{display:'block',width:'100%',minHeight:'44px',padding:'10px 12px',textAlign:'left',whiteSpace:'normal',overflowWrap:'anywhere',border:'0',borderRadius:'6px',font:'inherit',background:option.selected?'var(--mint-bg,#19362f)':'transparent',color:option.selected?'var(--mint,#7bd9b6)':'inherit',opacity:b.disabled?'.45':'1'});
   b.addEventListener('click',e=>{e.preventDefault();const changed=select.selectedIndex!==option.index;select.selectedIndex=option.index;refresh(record);close(true);if(changed){select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));}},{signal:events.signal});list.append(b);buttons.push(b);
  }
  const root=select.getRootNode();(root instanceof ShadowRoot?root:select.closest('dialog,#account-gate')||doc.body).append(popup);popup.showPopover();const r=button.getBoundingClientRect(),v=globalThis.visualViewport,w=v?.width||innerWidth,h=v?.height||innerHeight,x=v?.offsetLeft||0,y=v?.offsetTop||0;
  const below=y+h-r.bottom-8,above=r.top-y-8,height=Math.min(280,Math.max(below,above));
  const width=Math.min(Math.max(r.width,200),w-16);list.style.maxHeight=Math.max(44,height-12)+'px';
  Object.assign(popup.style,{width:width+'px',left:Math.max(x+8,Math.min(r.left,x+w-width-8))+'px'});
  popup.style.top=(below>=Math.min(280,list.scrollHeight+12)?r.bottom+4:Math.max(y+8,r.top-popup.offsetHeight-4))+'px';
  opened={record,popup,events};button.setAttribute('aria-expanded','true');
  const enabled=buttons.filter(b=>!b.disabled),active=enabled.find(b=>b.getAttribute('aria-selected')==='true')||enabled[0];active?.focus({preventScroll:true});active?.scrollIntoView({block:'nearest'});
  doc.addEventListener('pointerdown',e=>{if(!e.composedPath().includes(popup)&&!e.composedPath().includes(button))close();},{capture:true,signal:events.signal});
  doc.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);}else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const current=enabled.indexOf(popup.getRootNode().activeElement),next=e.key==='Home'?0:e.key==='End'?enabled.length-1:Math.max(0,Math.min(enabled.length-1,current+(e.key==='ArrowDown'?1:-1)));enabled[next]?.focus();}else if(e.key==='Tab')close();},{capture:true,signal:events.signal});
  doc.addEventListener('scroll',e=>{if(!e.composedPath().includes(popup))close();},{capture:true,signal:events.signal});
  globalThis.addEventListener('resize',()=>close(),{signal:events.signal});v?.addEventListener('resize',()=>close(),{signal:events.signal});
 }
 function enhance(select){
  if(records.has(select)||select.multiple||select.size>1||!select.getClientRects().length)return;
  const button=doc.createElement('button');button.type='button';button.setAttribute('role','combobox');button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','mobile-select-'+crypto.randomUUID());
  const name=select.getAttribute('aria-label')||[...(select.labels?.[0]?.childNodes||[])].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim();if(name)button.setAttribute('aria-label',name);
  const text=doc.createElement('span'),arrow=doc.createElement('span');text.style.cssText='min-width:0;overflow:hidden;text-overflow:ellipsis';arrow.textContent='⌄';arrow.setAttribute('aria-hidden','true');button.append(text,arrow);
  Object.assign(button.style,{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',width:'100%',minWidth:'0',minHeight:'40px',padding:'8px 10px',font:'inherit',fontSize:'16px',textAlign:'left',border:'1px solid var(--line,#344454)',borderRadius:'6px',background:'var(--bg,#10161e)',color:'inherit',boxSizing:'border-box'});
  const record={select,button,display:select.style.display,hooks:[],events:new AbortController()};records.set(select,record);select.style.display='none';select.after(button);
  for(const name of ['value','selectedIndex']){const own=Object.getOwnPropertyDescriptor(select,name),base=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,name);if(own||!base?.set)continue;Object.defineProperty(select,name,{configurable:true,get(){return base.get.call(this);},set(value){base.set.call(this,value);refresh(record);}});record.hooks.push(name);}
  button.addEventListener('click',e=>{e.preventDefault();show(record);},{signal:record.events.signal});button.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();show(record);}},{signal:record.events.signal});
  select.addEventListener('change',()=>refresh(record),{signal:record.events.signal});refresh(record);
 }
 function scan(root){
  if(!roots.has(root)){const observer=new MutationObserver(changes=>{if(opened&&changes.some(m=>m.target===opened.record.select||opened.record.select.contains(m.target)))close();schedule();});observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','hidden','selected','open']});roots.set(root,observer);}
  for(const select of root.querySelectorAll('select'))enhance(select);
  for(const node of root.querySelectorAll('*'))if(node.shadowRoot)scan(node.shadowRoot);
 }
 function release(record){record.events.abort();for(const name of record.hooks)delete record.select[name];record.select.style.display=record.display;record.button.remove();records.delete(record.select);}
 function reconcile(){queued=false;if(closed)return;for(const record of records.values()){if(!record.select.isConnected){if(opened?.record===record)close();release(record);}else refresh(record);}for(const [root,observer]of roots)if(root!==doc&&!(root.host||root).isConnected){observer.disconnect();roots.delete(root);}for(const root of doc.querySelectorAll('dialog,#account-gate'))scan(root);}
 function schedule(){if(!queued){queued=true;queueMicrotask(reconcile);}}
 doc.addEventListener('close',()=>close(),{capture:true,signal:life.signal});const bodyObserver=new MutationObserver(schedule);bodyObserver.observe(doc.body,{childList:true});reconcile();
 return ()=>{closed=true;close();life.abort();bodyObserver.disconnect();for(const observer of roots.values())observer.disconnect();roots.clear();for(const record of records.values())release(record);};
}
