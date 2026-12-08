// Electron 45's Sparkplug path has a large startup cost under Rosetta in our
// four-chart workload. Keep optimizing JIT tiers and the native defaults; only
// bypass this baseline tier when macOS reports actual x64 translation.
function configureRuntime(app,{platform=process.platform,arch=process.arch,setV8Flags=require('node:v8').setFlagsFromString}={}){
  const translated=platform==='darwin'&&arch==='x64'&&app.runningUnderARM64Translation===true;
  // UtilityProcess parses Chromium's --js-flags form. A bare V8 option appears
  // in process.execArgv but is ignored by its V8 isolate (and child workers).
  const execArgv=translated?['--js-flags=--no-sparkplug']:[];
  if(translated){
    const existing=app.commandLine.getSwitchValue('js-flags');
    setV8Flags('--no-sparkplug');
    app.commandLine.appendSwitch('js-flags',[existing,'--no-sparkplug'].filter(Boolean).join(' '));
  }
  return {translated,execArgv};
}
module.exports={configureRuntime};
