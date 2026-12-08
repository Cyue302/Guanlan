import {translateText,uiLanguage} from './i18n.js';
// Translate presentation only. Form values, account data, news, research text and
// user drawings are never rewritten. Weak maps do not retain detached dialogs.
const excluded='script,style,textarea,pre,code,canvas,[contenteditable],[translate="no"],.ai-question,.ai-live-result,.note-card[data-note],.note-content,.vela-content-body,[data-answer],[data-events],.news-original';
export function installLocalization(root=document.documentElement){
 if(!root?.ownerDocument||typeof MutationObserver==='undefined')return {refresh(){},destroy(){}};
 let language=uiLanguage(),stopped=false;
 if(root===document.documentElement)globalThis.guanlanTranslate=translateText;
 const texts=new WeakMap(),attributes=new WeakMap();
 const allowed=node=>node.nodeType===1? !node.closest(excluded):!!node.parentElement&&!node.parentElement.closest(excluded);
 function text(node){if(!allowed(node))return;const old=texts.get(node),source=old&&node.data===old.rendered?old.source:node.data,rendered=translateText(source,language);texts.set(node,{source,rendered});if(node.data!==rendered)node.data=rendered;}
 function element(el){if(!allowed(el))return;if(el.tagName==='OPTION'&&!el.hasAttribute('value'))el.setAttribute('value',el.value);let map=attributes.get(el);if(!map){map=new Map();attributes.set(el,map);}for(const key of ['title','placeholder','aria-label','alt']){if(!el.hasAttribute(key))continue;const value=el.getAttribute(key),old=map.get(key),source=old&&value===old.rendered?old.source:value,rendered=translateText(source,language);map.set(key,{source,rendered});if(value!==rendered)el.setAttribute(key,rendered);}}
 function visit(node){if(node.nodeType===3){text(node);return;}if(node.nodeType!==1&&node.nodeType!==11||node.nodeType===1&&!allowed(node))return;if(node.nodeType===1)element(node);const walker=node.ownerDocument.createTreeWalker(node,1|4,{acceptNode:n=>allowed(n)?1:2});while(walker.nextNode()){const n=walker.currentNode;if(n.nodeType===3)text(n);else element(n);}}
 const observer=new MutationObserver(records=>{if(stopped)return;for(const record of records){if(record.type==='characterData')text(record.target);else if(record.type==='attributes')element(record.target);else for(const node of record.addedNodes)visit(node);}});
 function refresh(){language=uiLanguage();if(root.nodeType===1)root.lang=language;visit(root);if(root===document.documentElement){document.title=language==='en'?'Guanlan':'观澜 / Guanlan';dispatchEvent(new CustomEvent('guanlan-language',{detail:{language}}));}}
 refresh();observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','placeholder','aria-label','alt']});
 const systemChanged=()=>refresh();globalThis.addEventListener('languagechange',systemChanged);
 return {refresh,destroy(){stopped=true;observer.disconnect();globalThis.removeEventListener('languagechange',systemChanged);}};
}
