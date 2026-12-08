import {build} from 'esbuild';
import {mkdir,rm,cp,writeFile,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
const stage=path.resolve('release/app');await rm(stage,{recursive:true,force:true});await mkdir(stage,{recursive:true});
// An explicit allowlist: no data/, browser profiles, tests, reports, or home files.
await cp('prototype',path.join(stage,'prototype'),{recursive:true,filter:source=>!path.basename(source).startsWith('.')});
await mkdir(path.join(stage,'desktop'));
for(const file of ['main.cjs','preload.cjs','verification.cjs','self-test.cjs','runtime-options.cjs'])await cp(`desktop/${file}`,path.join(stage,'desktop',file));
await cp('assets/desktop/icon.png',path.join(stage,'icon.png'));
const backend=await build({metafile:true,entryPoints:['desktop/backend.mjs'],bundle:true,platform:'node',format:'esm',target:'node24',outfile:path.join(stage,'backend.mjs'),banner:{js:"import {createRequire as guanlanCreateRequire} from 'node:module';const require=guanlanCreateRequire(import.meta.url);"},sourcemap:false});
const worker=await build({metafile:true,entryPoints:['account-worker.mjs'],bundle:true,platform:'node',format:'esm',target:'node24',outfile:path.join(stage,'account-worker.mjs'),banner:{js:"import {createRequire as guanlanCreateRequire} from 'node:module';const require=guanlanCreateRequire(import.meta.url);"},sourcemap:false});
const pkg=JSON.parse(await readFile('package.json','utf8'));
await writeFile(path.join(stage,'package.json'),JSON.stringify({name:'guanlan',productName:'Guanlan',version:pkg.version,description:pkg.description,main:'desktop/main.cjs',author:'Guanlan contributors',license:'MIT',private:true},null,2));
await cp('LICENSE',path.join(stage,'LICENSE'));
await cp('node_modules/ws/LICENSE',path.join(stage,'WS-LICENSE.txt'));
const dependencies=new Set();
for(const input of Object.keys({...backend.metafile.inputs,...worker.metafile.inputs})){
  const match=/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
  if(match)dependencies.add(match[1]);
}
const licenses=['THIRD_PARTY_NOTICES.md','node_modules/hash-wasm/LICENSE'];
for(const directory of [...dependencies].sort()){
  if(directory==='node_modules/ws')continue;
  for(const file of (await readdir(directory)).sort()){
    if(/^(?:licen[cs]e|notice|copyright)(?:\..*|notice\.txt)?$/i.test(file))licenses.push(path.join(directory,file));
  }
}
const notices=await Promise.all(licenses.map(async file=>`${file}\n\n${await readFile(file,'utf8')}`));
await writeFile(path.join(stage,'THIRD-PARTY-LICENSES.txt'),notices.join('\n\n---\n\n'));
console.log(`Clean desktop stage: ${stage}`);
