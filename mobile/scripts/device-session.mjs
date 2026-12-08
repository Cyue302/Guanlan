// One test device per session, bounded duration, cleanup on failure/SIGTERM.
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,open,unlink} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),adb='/opt/homebrew/share/android-commandlinetools/platform-tools/adb';
const [platform,target]=process.argv.slice(2);if(!['ios','android'].includes(platform)||!target)throw Error('Usage: device-session.mjs ios UUID | android AVD');
const attach=process.argv.includes('--attach'),durationMinutes=process.argv.includes('--interactive')?20:5;
const run=(exe,args)=>execFileSync(exe,args,{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});
const ios=()=>Object.values(JSON.parse(run('xcrun',['simctl','list','devices','booted','-j'])).devices).flat().filter(d=>d.state==='Booted');
const android=()=>run(adb,['devices']).split('\n').filter(s=>/^emulator-\d+\s/.test(s));
const free=()=>Number(run('memory_pressure',[]).match(/free percentage:\s*(\d+)%/)?.[1]||0);
await mkdir(path.join(root,'build'),{recursive:true});const lock=path.join(root,'build/device-session.lock');
const handle=await open(lock,'wx');await handle.writeFile(String(process.pid));
let monitor,deadline,child,started=false,stopping=false;const done=new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);globalThis.finishSession=resolve;});
async function cleanup(){if(stopping)return;stopping=true;clearInterval(monitor);clearTimeout(deadline);if(started){try{if(platform==='ios')run('xcrun',['simctl','shutdown',target]);else run(adb,['-s','emulator-5554','emu','kill']);}catch{}if(child&&child.exitCode===null)child.kill('SIGTERM');}await handle.close();await unlink(lock).catch(()=>{});console.log('CLOSED',platform,target,'free%',free());}
try{
 const currentIOS=ios(),currentAndroid=android();
 if(attach){if(platform!=='ios'||currentIOS.length!==1||currentIOS[0].udid!==target||currentAndroid.length)throw Error('只能接管指定的唯一 iOS 测试设备');}
 else if(currentIOS.length||currentAndroid.length)throw Error('已有模拟器运行，拒绝并行启动');
 if(free()<45)throw Error('可用内存不足45%，不启动模拟器');
 started=true;
 if(attach){/* Keep the user's active official login intact. */}
 else if(platform==='ios')run('xcrun',['simctl','boot',target]);
 else child=spawn('/opt/homebrew/share/android-commandlinetools/emulator/emulator',['-avd',target,'-port','5554','-memory','2048','-cores','2','-no-snapshot','-no-audio','-no-boot-anim',...(process.argv.includes('--visible')?[]:['-no-window'])],{stdio:'ignore'});
 monitor=setInterval(()=>{try{const available=free();console.log(new Date().toISOString(),'memory free%',available);if(available<35||ios().length+android().length>1){console.error('Memory/concurrency guard: stopping test');globalThis.finishSession();}}catch{globalThis.finishSession();}},10000);
 deadline=setTimeout(()=>{console.error(`${durationMinutes} minute device session limit`);globalThis.finishSession();},durationMinutes*60000);
 console.log('SESSION',process.pid,platform,target);await done;
}finally{await cleanup();}
