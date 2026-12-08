// One isolated worker owns exactly one unlocked account. Keys never enter its environment.
let current=null;
export const accountContext=()=>current;
export function setAccountContext(context){if(current)throw Error('账户环境不能切换');current=context;}
