// Presentation-only localization regression: no real accounts or network feeds.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const root=resolve('prototype'),server=createServer(async(req,res)=>{try{const file=resolve(root,'.'+new URL(req.url,'http://local').pathname);if(!file.startsWith(root+'/'))throw Error();res.setHeader('Content-Type','text/javascript');res.end(await readFile(file));}catch{res.statusCode=404;res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.GUANLAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({locale:'en-US'});await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);await page.setContent('<html><head></head><body><h1>观澜</h1><button id="save" title="保存笔记">保存笔记</button><select><option>跟随系统</option></select><p translate="no">保存笔记</p><textarea>保存笔记</textarea><div class="note-card" data-note="1">保存笔记</div><div id="host"></div></body></html>');
 await page.evaluate(async()=>{
  const {accountStorage}=await import('/account-storage.js');let language='en';accountStorage.getItem=key=>key==='guanlan.language'?language:null;
  const {installLocalization}=await import('/locale-dom.js');const controller=installLocalization();const shadow=document.querySelector('#host').attachShadow({mode:'open'});shadow.innerHTML='<button>取消</button><div data-answer>保存笔记</div>';const child=installLocalization(shadow);
  window.localeTest={controller,child,shadow,setLanguage(value){language=value;controller.refresh();child.refresh();}};
 });
 assert.equal(await page.title(),'Guanlan');assert.equal(await page.locator('h1').innerText(),'Guanlan');assert.equal(await page.locator('#save').innerText(),'Save note');assert.equal(await page.locator('option').getAttribute('value'),'跟随系统');assert.equal(await page.locator('[translate=no]').innerText(),'保存笔记');assert.equal(await page.locator('textarea').inputValue(),'保存笔记');assert.equal(await page.locator('.note-card').innerText(),'保存笔记');
 assert.equal(await page.evaluate(()=>localeTest.shadow.querySelector('button').textContent),'Cancel');assert.equal(await page.evaluate(()=>localeTest.shadow.querySelector('[data-answer]').textContent),'保存笔记');
 await page.evaluate(()=>{document.querySelector('#save').textContent='新建笔记';});await page.waitForFunction(()=>document.querySelector('#save').textContent==='New note');
 await page.evaluate(()=>localeTest.setLanguage('zh-CN'));assert.equal(await page.locator('#save').innerText(),'新建笔记');assert.equal(await page.title(),'观澜 / Guanlan');await page.evaluate(()=>localeTest.setLanguage('en'));assert.equal(await page.locator('#save').innerText(),'New note');
 await page.evaluate(()=>{localeTest.controller.destroy();localeTest.child.destroy();document.querySelector('#save').textContent='保存笔记';});await page.waitForTimeout(30);assert.equal(await page.locator('#save').innerText(),'保存笔记');
 console.log('PASS system/explicit languages, dynamic UI, Shadow DOM, user text, select values and observer teardown');
}finally{await browser.close();await new Promise(r=>server.close(r));}
