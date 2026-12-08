import {parentPort,workerData} from 'node:worker_threads';
import {setAccountContext} from './account-context.mjs';
setAccountContext(workerData.context);
Object.assign(process.env,workerData.environment);
delete process.env.GUANLAN_WEB_ORIGIN;
delete process.env.GUANLAN_PAIRING_FILE;
// A worker owns TV sessions, AI settings, custom sources, caches and the sync DB;
// account switching never mutates globals belonging to a different user.
process.parentPort={postMessage:value=>parentPort.postMessage(value),on:(name,fn)=>parentPort.on(name,value=>fn({data:value}))};
if(workerData.desktop)await import('./desktop/verification-client.mjs');
await import('./account-runtime.mjs');
