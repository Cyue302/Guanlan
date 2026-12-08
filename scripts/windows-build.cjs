const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const {spawnSync}=require('node:child_process');
const root=path.join(os.homedir(),'AppData','Local','GuanlanDesktopBuild');fs.mkdirSync(root,{recursive:true});
function run(command,args){const result=spawnSync(command,args,{cwd:root,stdio:'inherit',windowsHide:true});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}
const phase=process.argv[2]||'build';
if(phase==='build'){
  const input=path.join(os.homedir(),'guanlan-windows-input.zip');
  // Never retain a source file removed from the new allowlisted application.
  fs.rmSync(path.join(root,'release','app'),{recursive:true,force:true});
  run('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Expand-Archive -LiteralPath '${input.replaceAll("'","''")}' -DestinationPath '${root.replaceAll("'","''")}' -Force`]);
  fs.copyFileSync(path.join(root,'builder-package.json'),path.join(root,'package.json'));
  run('cmd.exe',['/d','/s','/c','npm install --no-audit --no-fund']);
  run(process.execPath,[path.join(root,'node_modules','electron-builder','cli.js'),'--config','electron-builder.config.cjs','--win']);
}
if(phase==='test'){
  const version=JSON.parse(fs.readFileSync(path.join(root,'release/app/package.json'))).version;
  const exe=path.join(root,'dist','win-unpacked','Guanlan.exe'),data=path.join(root,`smoke-${version}-profile`);
  for(let i=1;i<=2;i++){const report=path.join(root,`windows-${version}-smoke-${i}.json`);run(exe,[`--data-dir=${data}`,`--self-test=${report}`]);const result=JSON.parse(fs.readFileSync(report));console.log(JSON.stringify({round:i,...result},null,2));if(result.errors.length||!result.checks.rendererInitialized||!result.checks.cleanTVAccount||!result.checks.windowMaximized||!result.checks.windowNotFullscreen||i===2&&(!result.checks.sqliteRestored||!result.checks.upgradeStorage?.localStorageRestored||!result.checks.upgradeStorage?.indexedDBRestored))process.exit(1);}
}
console.log(`Build folder: ${root}`);
