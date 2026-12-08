import {parse} from 'acorn';
import {parseFragment} from 'parse5';
import {readdir,readFile,writeFile} from 'node:fs/promises';
const messages=new Map(),cjk=/[\u3400-\u9fff]/;
const clean=s=>s.replace(/\s+/g,' ').trim();
function add(text,file){text=clean(text);if(!cjk.test(text)||text.length>2200)return;if(!messages.has(text))messages.set(text,new Set());messages.get(text).add(file);}
function extract(s,file){
 if(!cjk.test(s))return;
 if(!/<\/?[a-z][^>]*>/i.test(s)){add(s,file);return;}
 function walk(n){if(n.nodeName==='#text')add(n.value,file);for(const a of n.attrs||[])if(['title','placeholder','aria-label','alt'].includes(a.name))add(a.value,file);for(const ch of n.childNodes||[])walk(ch);}
 walk(parseFragment(s));
}
function walk(node,file){
 if(node.type==='Literal'&&typeof node.value==='string')extract(node.value,file);
 if(node.type==='TemplateLiteral')extract(node.quasis.map((q,i)=>q.value.cooked+(i<node.expressions.length?`{${i}}`:'')).join(''),file);
 for(const value of Object.values(node))if(Array.isArray(value)){for(const n of value)if(n?.type)walk(n,file);}else if(value?.type)walk(value,file);
}
for(const dir of ['prototype','market-data','.'])for(const f of await readdir(dir)){if(!/\.(?:js|mjs)$/.test(f)||/\.test\./.test(f))continue;const file=dir+'/'+f;if(['build-prototype.mjs','check-syntax.mjs'].includes(f))continue;walk(parse(await readFile(file,'utf8'),{ecmaVersion:'latest',sourceType:'module'}),file);}
extract(await readFile('prototype/index.html','utf8'),'prototype/index.html');
const output=JSON.stringify([...messages].map(([text,files])=>({text,files:[...files]})),null,2);
if(process.argv[2])await writeFile(process.argv[2],output);else console.log(output);
console.error('Messages',messages.size);
