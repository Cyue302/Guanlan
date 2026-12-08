import {execFileSync} from 'node:child_process';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
const forbidden=/(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-proj-[A-Za-z0-9_-]{20,}|sk-ant-api\d+-[A-Za-z0-9_-]{20,}|Disposable-mobile-native|__mobileSmoke|__networkSmoke|__authSmoke|(?:auth|review|fold|notification)-smoke|native loopback wrong-state|native-(?:ui-test|duo-check|notify-check)|:(?:4317[789]|43200)\/report)/;
let count=0;
async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isSymbolicLink())throw Error('Unexpected packaged symlink '+file);if(e.isDirectory())await walk(file);else{const data=await readFile(file);if(forbidden.test(data.toString('utf8')))throw Error('Secret or test harness marker: '+file);count++;}}}
await walk(path.join(root,'www'));
const {version}=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
for(const name of [`Guanlan-${version}-android.apk`,`Guanlan-${version}-ios-unsigned.ipa`]){
 const file=path.join(root,'build',name),entries=execFileSync('/usr/bin/unzip',['-Z1',file],{encoding:'utf8'}).trim().split('\n');
 for(const entry of entries){if(/(?:^|\/)(?:\.env(?:\..*)?|auth\.json|cookies\.json|[^/]+\.heapsnapshot|[^/]+\.vault\.json|[^/]+\.(?:keystore|jks|p12|mobileprovision))$/i.test(entry))throw Error('Private artifact in package '+entry);if(/\.(?:js|json|html|css|txt)$/.test(entry)){const content=execFileSync('/usr/bin/unzip',['-p',file,entry],{maxBuffer:50*1024*1024});if(forbidden.test(content.toString('utf8')))throw Error('Secret/test marker in '+name+':'+entry);}}
 console.log('PASS public-assets/privacy audit',name,entries.length,'entries');
}
console.log('PASS staged public files',count);
