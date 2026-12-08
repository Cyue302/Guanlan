import http from 'node:http';
import { handleMarketRequest, handleDataSourceRequest, getMarketCatalog, fetchMarketBars, setTradingViewSessionProvider, clearMarketCache, liveQuoteHub, setGlobalRefreshGetter, setCapturedMarketStore } from './market-data.mjs';
import { createCapturedMarketStore } from './market-data/captured-store.mjs';
import { parseStartupCliOptions, createRefreshController } from './refresh-config.mjs';
import { createAlertService } from './server-alerts.mjs';
import { tradingViewAuth, getTradingViewSession, onTradingViewSessionChange } from './tradingview-auth.mjs';
import { createAIService } from './ai-service.mjs';
import { createConfiguredSyncService } from './sync-service.mjs';
import {createAccountSyncProxy} from './account-sync.mjs';

const cliStartup = parseStartupCliOptions();
const port = cliStartup.port;
const refreshController = createRefreshController({ initialSeconds: cliStartup.refreshSeconds });
setGlobalRefreshGetter(() => refreshController.get());
const capturedStore = createCapturedMarketStore();
setCapturedMarketStore(capturedStore);
liveQuoteHub.setTickRecorder(q => capturedStore.recordTick(q));
const ai=createAIService();
const accountSync=createAccountSyncProxy();
const personalSync=await createConfiguredSyncService({directory:process.env.SYNC_DATA_DIR,allowLocalPairing:true,authorizeSession:()=>true});
const alerts=createAlertService({fetchMarketBars,getMarketCatalog,authorizeBearer:personalSync.authorizeBearer});
setTradingViewSessionProvider(getTradingViewSession);
onTradingViewSessionChange(()=>{clearMarketCache();liveQuoteHub.resetTV();});
// Begin restoring before serving chart requests. Authentication methods share
// this task, so no request can silently use anonymous data while it is pending.
void tradingViewAuth.restore().catch(()=>{});
const server = http.createServer(async (req,res) => {
  try {
    if(process.env.GUANLAN_DESKTOP_TOKEN&&req.headers['x-guanlan-desktop']!==process.env.GUANLAN_DESKTOP_TOKEN){res.writeHead(403);res.end('Private desktop service');return;}
    if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(req.headers.host||'')){res.writeHead(403);res.end('Localhost only');return;}
    const url = new URL(req.url, 'http://localhost');
    // The outer account server owns session, Origin and JSON checks. This
    // worker accepts only the private capability issued for its account.
    if(await accountSync.handle(req,res,url))return;
    if(await personalSync.handle(req,res,url))return;
    if(url.pathname==='/api/health'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ok:true,app:'guanlan-research-terminal',version:4,refreshSeconds:refreshController.get()}));return;}
    if(await refreshController.handle(req,res,url))return;
    if(await capturedStore.handle(req,res,url))return;
    if(url.pathname.startsWith('/api/tradingview/auth/')){if(await tradingViewAuth.handle(req,res,url))return;}
    if(await handleMarketRequest(req,res,url))return;
    if(await handleDataSourceRequest(req,res,url))return;
    if(await ai.handle(req,res,url))return;
    if(await alerts.handle(req,res,url))return;
    res.writeHead(404);res.end('Not found');
  } catch {if(!res.headersSent){res.writeHead(500);res.end('Account request failed');}else res.destroy();}
});
server.listen(port,'127.0.0.1',()=>{alerts.start();const actualPort=server.address().port;process.parentPort?.postMessage({type:'ready',port:actualPort});});
let closing=false;
async function shutdown(){if(closing)return;closing=true;liveQuoteHub.close();capturedStore.close();server.close();await Promise.allSettled([alerts.stop(),tradingViewAuth.close(),ai.close(),accountSync.close()]);await personalSync.close();process.exit(0);}
process.parentPort?.on('message',event=>{if(event.data?.type==='shutdown')void shutdown();});
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
