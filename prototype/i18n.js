import english from './locales/en.js';
import {accountStorage} from './account-storage.js';
export const LANGUAGE_KEY='guanlan.language';
export const LANGUAGE_OPTIONS=['system','zh-CN','en'];
export function resolveLanguage(preference='system',languages=globalThis.navigator?.languages||[globalThis.navigator?.language||'en']){
 if(preference==='en'||preference==='zh-CN')return preference;
 return /^zh(?:-|$)/i.test(languages?.[0]||'en')?'zh-CN':'en';
}
export function languagePreference(){return LANGUAGE_OPTIONS.includes(accountStorage.getItem(LANGUAGE_KEY))?accountStorage.getItem(LANGUAGE_KEY):'system';}
export const uiLanguage=()=>resolveLanguage(languagePreference());
export const chartLocale=()=>uiLanguage()==='en'?'en':'zh-Hans';
const cjk=/[\u3400-\u9fff]/,normalize=s=>s.replace(/\s+/g,' ').trim();
const escaped=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const patterns=Object.entries(english).filter(([s])=>/\{\d+\}/.test(s)).sort((a,b)=>b[0].replace(/\{\d+\}/g,'').length-a[0].replace(/\{\d+\}/g,'').length).map(([source,translated])=>{
 const ids=[];let cursor=0,pattern='';for(const match of source.matchAll(/\{(\d+)\}/g)){pattern+=escaped(source.slice(cursor,match.index))+'(.*?)';ids.push(match[1]);cursor=match.index+match[0].length;}pattern+=escaped(source.slice(cursor));return {regex:new RegExp('^'+pattern+'$','u'),ids,translated};
});
const cache=new Map();
export function translateText(value,language=uiLanguage()){
 const text=String(value??'');if(language!=='en'||!cjk.test(text))return text;
 const source=normalize(text);if(cache.has(source))return text.replace(text.trim(),cache.get(source));
 let output=english[source];
 if(output===undefined)for(const p of patterns){const match=p.regex.exec(source);if(match){const args=Object.fromEntries(p.ids.map((id,i)=>[id,match[i+1]]));output=p.translated.replace(/\{(\d+)\}/g,(_,id)=>args[id]??'');break;}}
 if(output===undefined)return text;
 if(cache.size>=1000)cache.delete(cache.keys().next().value);cache.set(source,output);
 return text.replace(text.trim(),output);
}
export function saveLanguage(value){if(!LANGUAGE_OPTIONS.includes(value))throw Error('Invalid language');accountStorage.setItem(LANGUAGE_KEY,value);}
