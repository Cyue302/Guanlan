import {readdir,readFile,writeFile,mkdir,rm,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
const mobile=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),source=path.resolve(mobile,'../prototype'),dest=path.join(mobile,'www');
await rm(dest,{recursive:true,force:true});await mkdir(dest,{recursive:true});
async function copy(dir,relative='') {for(const entry of await readdir(dir,{withFileTypes:true})){const rel=path.join(relative,entry.name),from=path.join(dir,entry.name),to=path.join(dest,rel);if(entry.isSymbolicLink())throw Error('Public assets cannot contain symlinks');if(entry.isDirectory()){await mkdir(to,{recursive:true});await copy(from,rel);}else if(/\.(?:js|css|html|svg|png|webmanifest|txt)$/.test(entry.name)&&entry.name!=='sw.js'){await copyFile(from,to);}}}
await readFile(path.join(source,'mobile-entry.js'),'utf8');
await copy(source);
let html=await readFile(path.join(dest,'index.html'),'utf8');
if(!html.includes('./account-bootstrap.js'))throw Error('Bootstrap entry not found');
html=html.replace('./account-bootstrap.js','./mobile-entry.js');
await writeFile(path.join(dest,'index.html'),html);
// Small ESM bridge wrapper is public code; native plugin implementation remains in the host.
const core=await readFile(path.join(mobile,'node_modules/@capacitor/core/dist/index.js'),'utf8');
await writeFile(path.join(dest,'capacitor-core.js'),core);
await writeFile(path.join(dest,'mobile-native.js'),`import {registerPlugin,CapacitorHttp,SystemBars} from './capacitor-core.js';\nexport const DeviceProfile=registerPlugin('DeviceProfile');\nexport const Filesystem=registerPlugin('Filesystem');\nexport const Share=registerPlugin('Share');\nexport const LocalNotifications=registerPlugin('LocalNotifications');\nexport {CapacitorHttp,SystemBars};\n`);
for(const entry of ['mobile-market.js','mobile-ai.js','mobile-custom-sources.js']) {
 await build({entryPoints:[path.join(source,entry)],outfile:path.join(dest,entry),bundle:true,format:'esm',platform:'browser',target:'es2022',alias:{'node:crypto':path.join(source,'mobile-market-crypto.js'),'ws':path.join(source,'mobile-market-websocket.js')},plugins:[{name:'mobile-proxy',setup(b){b.onResolve({filter:/^\.\/article-evidence\.mjs$/},()=>({path:path.join(source,'mobile-article.js')}));b.onResolve({filter:/(?:account-storage|vault-session)\.js$/},args=>({path:'./'+path.basename(args.path),external:true}));b.onResolve({filter:/^\.\/proxy\.mjs$/},args=>args.importer.includes('/market-data/')?{path:path.join(source,'mobile-market-proxy.js')}:undefined);}}]});
}
const packageInfo=JSON.parse(await readFile(path.join(mobile,'package.json'),'utf8'));
const notices=[await readFile(path.resolve(mobile,'../THIRD_PARTY_NOTICES.md'),'utf8')];
for(const name of Object.keys(packageInfo.dependencies))notices.push(name+'\n\n'+await readFile(path.join(mobile,'node_modules',name,'LICENSE'),'utf8'));
await writeFile(path.join(dest,'THIRD-PARTY-LICENSES.txt'),notices.join('\n\n---\n\n'));
console.log('Staged only public prototype assets and licenses into mobile/www');
