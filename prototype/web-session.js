import {vaultSession} from './vault-session.js';
import {bindAccountSave,lockAccount} from './account-actions.js';
export async function readWebSession(){const v=vaultSession();return v?{enabled:true,username:v.descriptor.username,offline:v.offline}:{blocked:true};}
export function mountWebSession({save,client,notify,stop,destroy}){const v=vaultSession(),button=document.querySelector('#web-logout');if(!v||!button)return;button.hidden=false;button.textContent=`${v.descriptor.username} · 锁定 / 切换用户`;bindAccountSave(async()=>{client.stop();await stop?.();const saved=await save();if(saved){await client.close();destroy?.();}return saved;},save);button.onclick=()=>void lockAccount().catch(e=>notify(e.message));}
