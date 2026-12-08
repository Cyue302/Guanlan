const fs=require('node:fs/promises');
const path=require('node:path');
module.exports=async context=>{
 if(context.electronPlatformName!=='darwin')return;
 const resources=path.join(context.appOutDir,'Guanlan.app','Contents','Resources');
 for(const [language,name] of [['en','Guanlan'],['zh-Hans','观澜']]){
  const dir=path.join(resources,language+'.lproj');await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,'InfoPlist.strings'),`"CFBundleDisplayName" = "${name}";\n"CFBundleName" = "${name}";\n`);
 }
};
