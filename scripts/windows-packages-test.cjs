const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const{spawnSync}=require('node:child_process');
const root=path.join(os.homedir(),'AppData/Local/GuanlanDesktopBuild');
const version=JSON.parse(fs.readFileSync(path.join(root,'release/app/package.json'))).version;
function run(command,args){const r=spawnSync(command,args,{cwd:root,stdio:'inherit',windowsHide:true,timeout:180000});if(r.error)throw r.error;if(r.status!==0)throw Error(`Process exited ${r.status}`);}
function check(name,exe){const output=path.join(root,`${name}-${version}.json`);run(exe,[`--data-dir=${path.join(root,`${name}-${version}-profile`)}`,`--self-test=${output}`]);const result=JSON.parse(fs.readFileSync(output));console.log(JSON.stringify({name,checks:result.checks,errors:result.errors}));if(result.errors.length||!result.checks.rendererInitialized||!result.checks.cleanTVAccount||!result.checks.sqliteWrite||!result.checks.windowMaximized||!result.checks.windowNotFullscreen)throw Error(`${name} failed`);}
check('windows-portable',path.join(root,`dist/Guanlan-${version}-windows-x64-Portable.exe`));
const install=path.join(root,'installer-check');run(path.join(root,`dist/Guanlan-${version}-windows-x64-Setup.exe`),['/S',`/D=${install}`]);
try{check('windows-installer',path.join(install,'Guanlan.exe'));}finally{const uninstall=path.join(install,'Uninstall Guanlan.exe');if(fs.existsSync(uninstall))run(uninstall,['/S','/currentuser',`_?=${install}`]);if(fs.existsSync(path.join(install,'Guanlan.exe')))throw Error('Test installation was not removed');}
