import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createTradingViewSessionStore} from '../tradingview-session-store.mjs';
import path from 'node:path';
import os from 'node:os';
const needles=[],seen=new Set();
function secret(label,value){const bytes=Buffer.isBuffer(value)?value:typeof value==='string'?Buffer.from(value):null;if(bytes?.length>=8&&!seen.has(bytes.toString('base64'))){seen.add(bytes.toString('base64'));needles.push({label,bytes});}}
const record=await createTradingViewSessionStore().load();if(record){secret('TradingView account',record.username);for(const cookie of record.cookies)secret('TradingView cookie',cookie.value);}
function credentials(value){if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){if(/password|secret|token|cookie|api.?key|private.?key/i.test(key))secret('personal credential',item);if(item&&typeof item==='object')credentials(item);}}
const desktopData=process.platform==='darwin'?path.join(os.homedir(),'Library/Application Support/Guanlan Research/data'):process.platform==='win32'?path.join(process.env.APPDATA||os.homedir(),'Guanlan Research/data'):path.join(os.homedir(),'.config/Guanlan Research/data');
for(const file of ['data/deployment/web-access.json','data/personal-sync/access.json','data/ai.json',path.join(os.homedir(),'.guanlan-research/ai.json'),path.join(os.homedir(),'.codex/auth.json'),path.join(desktopData,'ai.json'),path.join(desktopData,'personal-sync/access.json')]){try{credentials(JSON.parse(await readFile(file,'utf8')));}catch(error){if(error.code!=='ENOENT')throw Error('Cannot inspect local credential configuration; contents withheld');}}
for(const file of ['data/custom-sources.key',path.join(os.homedir(),'.guanlan-research/tradingview/session.key'),path.join(desktopData,'tradingview/session.key'),path.join(desktopData,'custom-sources.key')]){try{secret('local encryption key',await readFile(file));}catch(error){if(error.code!=='ENOENT')throw Error('Cannot inspect local encryption key; contents withheld');}}
for(const [key,value] of Object.entries(process.env))if(/password|secret|token|api.?key|private.?key/i.test(key))secret('environment credential',value);
secret('developer home path',os.homedir());
// Inspect the exact complete index that will be committed, not just the diff.
const files=execFileSync('git',['ls-files','--cached','-z'],{encoding:'utf8'}).split('\0').filter(Boolean),failures=[];
if(!files.length)throw Error('No indexed files to inspect');
for(const file of files){
  if(/^(?:data|dist|release|node_modules)\/|(?:^|\/)(?:\.env(?:\..*)?|auth\.json|access\.json|Cookies|Login Data|.*\.(?:key|pem|sqlite(?:-wal|-shm)?|enc\.json))$/.test(file)&&!file.endsWith('.example'))failures.push({file,reason:'private/generated path'});
  const bytes=execFileSync('git',['show',`:${file}`],{maxBuffer:30*1024*1024});
  for(const needle of needles)if(bytes.includes(needle.bytes))failures.push({file,reason:needle.label});
  if(/-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[0-9A-Za-z-]{20,})/.test(bytes.toString()))failures.push({file,reason:'credential pattern'});
}
const report={checkedAt:new Date().toISOString(),scope:'complete Git index',files:files.length,knownValuesChecked:needles.length,failures};await mkdir('data/deployment',{recursive:true});await writeFile('data/deployment/public-source-audit.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(failures.length)process.exit(1);
