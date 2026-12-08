import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccount} from '../prototype/account-crypto.js';
import {encryptDrawingVersion,decryptDrawingVersion,mergeImportedDrawings} from '../prototype/drawing-transfer.js';
const document={version:1,drawings:[{id:'line-1',type:'trend',anchors:[{time:1,price:100}],props:{text:'private drawing text'}}]};
test('drawing export is encrypted and opens only under matching account credentials across devices',async()=>{
 const password='long-test-drawing-password',a=await createAccount('export-test',password),b=await createAccount('export-test',password),wrong=await createAccount('export-test','different-test-password'),other=await createAccount('other-account',password);
 const version={key:'spx:all:tradingview%7Cbasis-1',document},file=await encryptDrawingVersion(version,'spx',a);
 assert(!JSON.stringify(file).includes('private drawing text'));assert(!JSON.stringify(file).includes(version.key));
 const restored=await decryptDrawingVersion(file,b);assert.equal(restored.scope,version.key);assert.deepEqual(restored.document,document);
 await assert.rejects(decryptDrawingVersion(file,wrong));await assert.rejects(decryptDrawingVersion(file,other));
 const tampered=structuredClone(file);tampered.box.ciphertext=(tampered.box.ciphertext[0]==='A'?'B':'A')+tampered.box.ciphertext.slice(1);await assert.rejects(decryptDrawingVersion(tampered,a));
 await assert.rejects(encryptDrawingVersion(version,'other-symbol',a));await assert.rejects(encryptDrawingVersion(version,'spx',null));
});
test('drawing import preserves conflicting local data and remaps imported links',()=>{
 const incoming=structuredClone(document);incoming.drawings[0].anchors[0].price=110;incoming.drawings.push({id:'event-1',type:'text',anchors:[],props:{event:{drawingId:'line-1'}}});
 const merged=mergeImportedDrawings(document,incoming);assert.equal(merged.drawings.length,3);assert.equal(merged.drawings[0].anchors[0].price,100);assert.notEqual(merged.drawings[1].id,'line-1');assert.equal(merged.drawings[2].props.event.drawingId,merged.drawings[1].id);
 assert.deepEqual(mergeImportedDrawings(document,document),document);
});
