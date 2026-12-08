import {accountStorage,flushAccountStorage} from './account-storage.js';
import {createRequestScope} from './request-scope.js';
const KEY='guanlan.mobile.provider-keys.v1';
export function mobileProviderKeys(){try{return JSON.parse(accountStorage.getItem(KEY)||'{}');}catch{return {};}}
export async function configureMobileProviderKeys(input){
 const value=mobileProviderKeys();
 if(input){if(input.clear)value.alpaca={};else if(input.keyId||input.secretKey){for(const key of ['keyId','secretKey'])if(typeof input[key]!=='string'||!input[key].trim()||input[key].length>8192||/[\r\n\0]/.test(input[key]))throw Error('请填写有效的 Alpaca Key ID 和 Secret Key');value.alpaca={keyId:input.keyId.trim(),secretKey:input.secretKey.trim()};}accountStorage.setItem(KEY,JSON.stringify(value));await flushAccountStorage();}
 return {ok:true,alpaca:{configured:!!value.alpaca?.keyId&&!!value.alpaca?.secretKey}};
}
export function mountMobileProviderSettings(container,{onChanged=()=>{}}={}){
 const requests=createRequestScope();let closed=false;
 container.innerHTML='<details class="ds-settings"><summary>本机 Alpaca IEX 数据</summary><p>密钥加密保存在当前账户中，直接连接 Alpaca；不通过桌面后端。留空保留，修改时须同时填写两项。</p><label>Key ID<input data-key type="password" autocomplete="new-password"></label><label>Secret Key<input data-secret type="password" autocomplete="new-password"></label><div class="ds-actions"><button data-save>保存并验证 AAPL 日线</button><button data-clear>清除密钥</button></div><p data-status role="status"></p></details>';
 const $=n=>container.querySelector('[data-'+n+']');
 const api=(path,body)=>requests.run(async signal=>{const r=await fetch(path,{signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});const v=await r.json();if(!r.ok||!v.ok)throw Error(v.error?.message||'连接失败');return v;});
 async function run(clear){try{const value=await api('/api/mobile/provider-keys',clear?{clear:true}:{keyId:$('key').value,secretKey:$('secret').value});if(closed)return;$('key').value='';$('secret').value='';if(clear){$('status').textContent='已清除 Alpaca 密钥';onChanged();return;}if(!value.alpaca.configured)throw Error('尚未配置密钥');const {publicAsset}=await import('./market-symbols.js');const result=await api('/api/market/bars?'+new URLSearchParams({asset:publicAsset('alpaca','AAPL').id,source:'alpaca',timeframe:'1d',limit:'10'}));if(!closed){$('status').textContent=`真实连接通过：${result.bars.length} 根 AAPL 日线；${result.delay.label}`;onChanged();}}catch(e){if(!closed)$('status').textContent=e.message;}}
 $('save').onclick=()=>void run(false);$('clear').onclick=()=>void run(true);void api('/api/mobile/provider-keys').then(v=>{if(!closed)$('status').textContent=v.alpaca.configured?'密钥已加密保存':'尚未配置密钥';}).catch(e=>{if(!closed)$('status').textContent=e.message;});
 return {destroy(){closed=true;requests.close();container.replaceChildren();}};
}
