import {spawn} from 'node:child_process';
import {mkdir,cp,rm,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const mobile=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=path.join(mobile,'build');
const {version}=JSON.parse(await readFile(path.join(mobile,'package.json'),'utf8'));
await mkdir(output,{recursive:true});
function run(exe,args,cwd=mobile,env={}){return new Promise((resolve,reject)=>{const p=spawn(exe,args,{cwd,env:{...process.env,...env},stdio:'inherit'});p.on('error',reject);p.on('exit',c=>c===0?resolve():reject(Error(`${exe} exited ${c}`)));});}
const platform=process.argv[2];
if(platform==='android'){
 if(!['GUANLAN_KEYSTORE','GUANLAN_STORE_PASSWORD','GUANLAN_KEY_PASSWORD','GUANLAN_KEY_ALIAS'].every(key=>process.env[key]))throw Error('Set Android signing environment variables; see docs/BUILD.md');
 const sdk=process.env.ANDROID_HOME||'/opt/homebrew/share/android-commandlinetools';
 await writeFile(path.join(mobile,'android/local.properties'),`sdk.dir=${sdk}\n`);
 await run('./gradlew',['--no-daemon','--max-workers=2','assembleRelease'],path.join(mobile,'android'),{ANDROID_HOME:sdk,JAVA_HOME:process.env.JAVA_HOME||'/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home'});
 await cp(path.join(mobile,'android/app/build/outputs/apk/release/app-release.apk'),path.join(output,`Guanlan-${version}-android.apk`));
}else if(platform==='ios'){
 const common=['-jobs','2','-project','ios/App/App.xcodeproj','-scheme','App','CODE_SIGNING_ALLOWED=NO'];
 await run('xcodebuild',[...common,'-configuration','Debug','-sdk','iphonesimulator','-destination','generic/platform=iOS Simulator','-derivedDataPath','build/ios-simulator','build']);
 await run('xcodebuild',[...common,'-configuration','Release','-sdk','iphoneos','-destination','generic/platform=iOS','-derivedDataPath','build/ios-device','build']);
 const payload=path.join(output,'ipa-staging/Payload');
 await rm(path.dirname(payload),{recursive:true,force:true});await mkdir(payload,{recursive:true});
 await cp(path.join(output,'ios-device/Build/Products/Release-iphoneos/App.app'),path.join(payload,'Guanlan.app'),{recursive:true});
 const ipa=path.join(output,`Guanlan-${version}-ios-unsigned.ipa`);
 await rm(ipa,{force:true});await run('/usr/bin/ditto',['-c','-k','--norsrc','--noextattr','--keepParent','Payload',ipa],path.dirname(payload));
 console.log(`Unsigned device IPA: ${ipa}\nSimulator app: ${output}/ios-simulator/Build/Products/Debug-iphonesimulator/App.app`);
}else throw Error('Usage: node scripts/build.mjs android|ios');
