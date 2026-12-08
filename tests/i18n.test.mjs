import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLanguage,translateText,LANGUAGE_OPTIONS} from '../prototype/i18n.js';
import english from '../prototype/locales/en.js';
import {preparePrompt} from '../prototype/ai-prompt.js';
test('language defaults to system with explicit Chinese and English overrides',()=>{
 assert.equal(resolveLanguage('system',['zh-TW','en']),'zh-CN');assert.equal(resolveLanguage('system',['en-US']),'en');assert.equal(resolveLanguage('system',['fr']),'en');assert.equal(resolveLanguage('en',['zh-CN']),'en');assert.equal(resolveLanguage('zh-CN',['en']),'zh-CN');assert.deepEqual(LANGUAGE_OPTIONS,['system','zh-CN','en']);
});
test('catalog covers visible controls and preserves template substitutions and unknown/user text',()=>{
 for(const label of ['观澜','文件','图表','菜单','新建笔记','绘图版本','跟随系统'])assert.notEqual(translateText(label,'en'),label,label);
 assert.equal(translateText('  观澜  ','en'),'  Guanlan  ');assert.equal(translateText('观澜','zh-CN'),'观澜');assert.equal(translateText('用户自己的研究结论 α','en'),'用户自己的研究结论 α');
 const key=Object.keys(english).find(k=>k.includes('保存记录 {0}'));
 assert.ok(key);assert.equal(translateText(key.replace('{0}','2030-01-02').replace('{1}','19'),'en'),english[key].replace('{0}','2030-01-02').replace('{1}','19'));
 for(const [source,value] of Object.entries(english)){assert.equal(typeof value,'string');assert.ok(value.length,source);assert.deepEqual([...source.matchAll(/\{(\d+)\}/g)].map(m=>m[1]).sort(),[...value.matchAll(/\{(\d+)\}/g)].map(m=>m[1]).sort(),source);}
});
test('AI response language follows selected UI while user prompt and evidence are unchanged',()=>{
 const question='用户原始问题',context={language:'en',title:'原始资料'};const prompt=preparePrompt(question,context,false);assert.match(prompt,/Respond in concise professional English/);assert.ok(prompt.includes(question));assert.ok(prompt.includes(JSON.stringify(context)));
});
