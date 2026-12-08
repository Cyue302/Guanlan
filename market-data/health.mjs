const health=new Map();
const networkErrors=new Set(['TV_CONNECTION','TV_TIMEOUT','TV_CLOSED','UPSTREAM_NETWORK','UPSTREAM_HTTP','RATE_LIMIT','EASTMONEY_QUOTE_NETWORK','EASTMONEY_COOLDOWN','EASTMONEY_TIMEOUT','EASTMONEY_CONNECTION_CLOSED','EASTMONEY_NETWORK','EASTMONEY_HISTORY_HTTP']);
export function reportSourceHealth(provider,error){if(!error)health.set(provider,{state:'available',checkedAt:Date.now()});else if(networkErrors.has(error.code))health.set(provider,{state:'unavailable',checkedAt:Date.now(),code:error.code,message:error.message});}
export function sourceHealth(provider,now=Date.now()){const value=health.get(provider);return value&&now-value.checkedAt<300000?{...value}:{state:'unknown'};}
export function sourcePenalty(provider){return sourceHealth(provider).state==='unavailable'?100:0;}
