import {listPackage,extractFile,statFile} from '@electron/asar';
import {readFile,readdir,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createTradingViewSessionStore} from '../tradingview-session-store.mjs';
const targets=process.argv.slice(2);if(!targets.length)targets.push('release/app');
const needles=[];
function secret(label,value){if(typeof value==='string'&&value.length>=5)needles.push({label,bytes:Buffer.from(value)});}
try{const record=await createTradingViewSessionStore().load();if(record){secret('TradingView account identity',record.username);for(const cookie of record.cookies)secret('TradingView session cookie',cookie.value);}}catch{throw Error('无法读取本机 TradingView 会话进行已知值排查；未输出会话内容');}
for(const file of [path.join(os.homedir(),'.guanlan-research/tradingview/session.key'),'data/custom-sources.key']){try{needles.push({label:'local encryption key',bytes:await readFile(file)});}catch(e){if(e.code!=='ENOENT')throw e;}}
for(const file of ['data/deployment/web-access.json','data/personal-sync/access.json',path.join(os.homedir(),'.guanlan-research/ai.json')]){try{const value=JSON.parse(await readFile(file,'utf8'));secret('personal web password',value.password);secret('personal sync token',value.token);secret('AI API key',value.api?.apiKey);}catch(e){if(e.code!=='ENOENT')throw e;}}
function credentials(value){if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){if(/password|secret|token|cookie|api.?key|private.?key/i.test(key))secret('personal credential',item);if(item&&typeof item==='object')credentials(item);}}
const desktopData=process.platform==='darwin'?path.join(os.homedir(),'Library/Application Support/Guanlan Research/data'):process.platform==='win32'?path.join(process.env.APPDATA||os.homedir(),'Guanlan Research/data'):path.join(os.homedir(),'.config/Guanlan Research/data');
for(const file of ['data/ai.json',path.join(os.homedir(),'.codex/auth.json'),path.join(desktopData,'ai.json'),path.join(desktopData,'personal-sync/access.json')]){try{credentials(JSON.parse(await readFile(file,'utf8')));}catch(error){if(error.code!=='ENOENT')throw Error('Cannot inspect local credential configuration; contents withheld');}}
for(const file of [path.join(desktopData,'tradingview/session.key'),path.join(desktopData,'custom-sources.key')]){try{needles.push({label:'local encryption key',bytes:await readFile(file)});}catch(error){if(error.code!=='ENOENT')throw Error('Cannot inspect local encryption key; contents withheld');}}
for(const [key,value] of Object.entries(process.env))if(/password|secret|token|api.?key|private.?key/i.test(key))secret('environment credential',value);
secret('developer home path',os.homedir());
const roots=new Set(['backend.mjs','account-worker.mjs','desktop','prototype','icon.png','LICENSE','WS-LICENSE.txt','THIRD-PARTY-LICENSES.txt','package.json']);
const banned=/(^|\/)(data|accounts|\.git|\.ssh|logs|Default|Session Storage|Local Storage|IndexedDB)(\/|$)|(^|\/)(account\.json|.*\.vault\.json|.*-recovery\.json|access\.json|session\.enc\.json|session\.key|custom-sources\.(json|key)|ai\.json|workspace\.sqlite.*|Cookies|Login Data|desktop\.log|\.env.*)$/i;
const report={verifiedAt:new Date().toISOString(),knownValuesChecked:needles.length,packages:[],failures:[]};
function inspect(name,bytes){if(banned.test(name))report.failures.push({file:name,reason:'private data path'});for(const needle of needles)if(bytes.includes(needle.bytes))report.failures.push({file:name,reason:needle.label});if(/-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[0-9A-Za-z-]{20,})/.test(bytes.toString()))report.failures.push({file:name,reason:'credential pattern'});}
for(const target of targets){const info=await stat(target);let count=0,bytes=0;
 if(info.isFile()&&target.endsWith('.asar')){const list=listPackage(target);for(const raw of list){const file=raw.replace(/^\//,'');if(!roots.has(file.split('/')[0]))report.failures.push({file,reason:'unexpected package root'});const entry=statFile(target,file);if(entry.files)continue;const content=extractFile(target,file);inspect(file,content);count++;bytes+=content.length;}}
 else if(info.isDirectory()){async function walk(dir,prefix=''){for(const entry of await readdir(dir,{withFileTypes:true})){const name=prefix+entry.name;if(!roots.has(name.split('/')[0]))report.failures.push({file:name,reason:'unexpected package root'});if(entry.isDirectory())await walk(path.join(dir,entry.name),`${name}/`);else{const content=await readFile(path.join(dir,entry.name));inspect(name,content);count++;bytes+=content.length;}}}await walk(target);}
 else throw Error('请提供干净构建目录或 app.asar');
 report.packages.push({target,files:count,bytes,...(info.isFile()?{sha256:createHash('sha256').update(await readFile(target)).digest('hex')}:{})});
}
await writeFile('docs/distribution-privacy-audit.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({packages:report.packages,knownValuesChecked:report.knownValuesChecked,failures:report.failures},null,2));if(report.failures.length)process.exit(1);
