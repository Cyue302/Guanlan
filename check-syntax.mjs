import {readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
for(const directory of ['.','prototype','market-data','tests','desktop','scripts','mobile/scripts','build','prototype/locales']){
  for(const entry of await readdir(directory,{withFileTypes:true})){
    if(!entry.isFile()||! /\.(?:[cm]?js)$/.test(entry.name))continue;
    const file=`${directory}/${entry.name}`,result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
    if(result.status!==0){process.stderr.write(result.stderr||`Syntax check failed: ${file}\n`);process.exit(1);}
  }
}
console.log('JavaScript syntax checks passed.');
