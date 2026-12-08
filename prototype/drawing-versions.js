/** Preserve original documents. Price versions never overwrite one another. */
export function drawingVersions(assetId,entities=[]){
  const versions=new Map();
  const grouped=new Map();
  for(const e of entities)if(e.kind==='drawing'&&!e.deleted&&e.scope?.split(':')[0]===encodeURIComponent(assetId)){
    if(!grouped.has(e.scope))grouped.set(e.scope,[]);grouped.get(e.scope).push(structuredClone(e.value));
  }
  for(const [scope,drawings]of grouped)versions.set(scope,{key:scope,document:{version:1,drawings}});
  return [...versions.values()];
}
