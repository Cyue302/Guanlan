import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrawing, drawingTypes, shapeContext } from '@luxalgo/vela/plugin';
import { deserializeDrawing } from '@luxalgo/vela';
import {
  CONTENT_TOOL_CATALOG, CONTENT_IMAGE_LIMITS, registerContentTools, installContentTools,
  contentNormalizeBox, contentResizeTable, contentNormalizeXUrl, contentParseOEmbed,
  contentValidateImageFile, contentNormalizeProps,
} from '../prototype/vela-content-tools.js';

registerContentTools();
const imageSource = 'data:image/png;base64,iVBORw0KGgo=';
const postUrl = 'https://x.com/Example/status/123456789';
const sampleProps = {
  anchoredtext: { text: '屏幕固定文字\n第二行', fontSize: 18 },
  anchorednote: { title: '事件记录', text: '用户自己的笔记' },
  table: { cells: [['名称', '数值'], ['样本', '123']] },
  image: { src: imageSource, name: 'local.png', imageWidth: 100, imageHeight: 50 },
  xpost: { url: postUrl, text: '实际引用', authorName: 'Example', source: 'official-oembed', fetchedAt: 1796300000 },
};

test('five distinct registered types are immutable and registration is idempotent', () => {
  const count = drawingTypes().length;
  registerContentTools(); assert.equal(drawingTypes().length, count);
  assert.equal(CONTENT_TOOL_CATALOG.length, 5);
  assert.equal(new Set(CONTENT_TOOL_CATALOG.map((d) => d.type)).size, 5);
  assert(Object.isFrozen(CONTENT_TOOL_CATALOG));
  CONTENT_TOOL_CATALOG.forEach((d) => assert(Object.isFrozen(d)));
});

for (const { type } of CONTENT_TOOL_CATALOG) {
  test(`${type} stores content and screen geometry through native serialization`, () => {
    const props = { ...sampleProps[type], screenBox: { x: .12, y: .25, w: .4, h: .3 } };
    const drawing = createDrawing(type, { paneId: 'price', anchors: [{ time: 120000, price: 12 }], props });
    assert.equal(drawing.anchorSchema().min, 1);
    const serialized = drawing.serialize();
    const restored = deserializeDrawing(JSON.parse(JSON.stringify(serialized)));
    assert.deepEqual(restored.serialize(), serialized);
    const proj = { width: 800, height: 500, barMs: 60000, xOf: (t) => t / 1000, yOf: (p) => p * 10, paneIdAtY: () => 'price', pxToPoint: (x, y) => ({ time: x * 1000, price: y / 10 }) };
    restored.shapes(shapeContext(restored.shapeData(proj), proj));
    restored.shapes(shapeContext(restored.shapeData({ ...proj, xOf: () => -10000, yOf: () => null }), { ...proj, xOf: () => -10000, yOf: () => null }));
    assert.deepEqual(restored.serialize().props.screenBox, props.screenBox, 'pan/zoom never changes screen geometry');
    assert.equal(restored.timeExtent(), null);
    assert.equal(restored.priceRange(), null);
    assert.deepEqual(restored.translateBody(999, 999, serialized.anchors), serialized.anchors);
    assert.deepEqual(restored.schema(), { fields: [] });
  });
}

test('screen geometry clamps invalid values and always fits the viewport', () => {
  for (const input of [null, {}, { x: 9, y: -5, w: .4, h: .3 }, { x: NaN, y: Infinity, w: -4, h: Infinity }, { w: 8, h: 8 }]) {
    const box = contentNormalizeBox(input);
    assert(Object.values(box).every(Number.isFinite));
    assert(box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0);
    assert(box.x + box.w <= 1 && box.y + box.h <= 1);
  }
});

test('table row and column edits preserve intersections without mutating the original', () => {
  const cells = [['a', 'b'], ['c', 'd']];
  const bigger = contentResizeTable(cells, 3, 4);
  assert.deepEqual(bigger, [['a', 'b', '', ''], ['c', 'd', '', ''], ['', '', '', '']]);
  bigger[0][0] = 'changed'; assert.equal(cells[0][0], 'a');
  assert.deepEqual(contentResizeTable(cells, 1, 1), [['a']]);
  assert.equal(contentResizeTable([], 10000, 10000).length, 20);
  assert.equal(contentResizeTable([], 10000, 10000)[0].length, 12);
});

test('local images enforce input size/type and cannot persist remote URLs or SVG', () => {
  assert(contentValidateImageFile({ type: 'image/png', size: 100 }));
  for (const file of [{ type: 'image/svg+xml', size: 100 }, { type: 'image/png', size: CONTENT_IMAGE_LIMITS.inputBytes + 1 }, { type: 'image/png', size: 0 }, null]) assert.throws(() => contentValidateImageFile(file));
  assert.equal(contentNormalizeProps('image', { src: imageSource }).src, imageSource);
  for (const src of ['https://example.com/private.png', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,${'A'.repeat(800000)}`, 'javascript:alert(1)']) assert.equal(contentNormalizeProps('image', { src }).src, '');
});

test('X URL normalization rejects non-post URLs, credentials, redirect domains and non-HTTPS', () => {
  assert.equal(contentNormalizeXUrl('https://www.twitter.com/Example/status/123456789?s=20#abc'), postUrl);
  for (const url of ['http://x.com/Example/status/123', 'https://x.com.evil.test/Example/status/123', 'https://a:b@x.com/Example/status/123', 'https://x.com:8080/Example/status/123', 'https://x.com/Example', 'https://x.com/Example/status/abc', 'file:///etc/passwd', '//x.com/Example/status/123']) assert.throws(() => contentNormalizeXUrl(url));
});

test('official oEmbed uses actual paragraph text, never script or fabricated fallback', () => {
  const payload = { ok: true, url: postUrl, authorName: 'Example', fetchedAt: 1796300000, html: '<blockquote class="twitter-tweet"><p lang="en">Actual &amp; quoted<br>line &#x1F642; <a href="https://t.co/example">media</a></p>&mdash; Example</blockquote><script>alert("bad")</script>' };
  const parsed = contentParseOEmbed(payload, postUrl);
  assert.equal(parsed.text, 'Actual & quoted\nline 🙂 media');
  assert.equal(parsed.source, 'official-oembed'); assert.equal(parsed.fetchedAt, payload.fetchedAt);
  assert(!JSON.stringify(parsed).includes('script'));
  assert.throws(() => contentParseOEmbed({ ok: true, html: '<blockquote>empty</blockquote>' }, postUrl), /没有可显示/);
  assert.throws(() => contentParseOEmbed({ ok: false, error: { message: '原帖不可用' } }, postUrl), /原帖不可用/);
  assert.throws(() => contentParseOEmbed({ ...payload, url: 'https://x.com/Other/status/777' }, postUrl), /不一致/);
});

test('manual quotations keep a distinct source and have no fake retrieval date', () => {
  const data = contentNormalizeProps('xpost', { url: postUrl, text: '用户实际粘贴', source: 'manual', fetchedAt: 1796300000 });
  assert.equal(data.source, 'manual'); assert.equal(data.fetchedAt, null);
  assert.equal(data.text, '用户实际粘贴');
});

// A small event/DOM fixture exercises the actual controller, not duplicated geometry code.
class ContentTestElement extends EventTarget {
  constructor(tag, doc) { super(); this.tagName = tag.toUpperCase(); this.ownerDocument = doc; this.children = []; this.style = {}; this.dataset = {}; this.attributes = {}; this.className = ''; this.value = ''; this.textContent = ''; this.parentNode = null; this.isConnected = true; this.classList = { toggle: (name, on) => { const classes = new Set(this.className.split(' ').filter(Boolean)); if (on) classes.add(name); else classes.delete(name); this.className = [...classes].join(' '); } }; }
  append(...nodes) { for (const node of nodes) { this.children.push(node); node.parentNode = this; } }
  replaceChildren(...nodes) { this.children.forEach((n) => { n.parentNode = null; }); this.children = []; this.append(...nodes); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((node) => node !== this); this.parentNode = null; this.isConnected = false; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  removeAttribute(key) { delete this.attributes[key]; }
  contains(node) { return this === node || this.children.some((child) => child.contains?.(node)); }
  closest(selector) { const selectors = selector.split(','); let node = this; while (node) { if (selectors.includes(node.tagName?.toLowerCase())) return node; node = node.parentNode; } return null; }
  querySelector(selector) { return this.walk().find((node) => selector.startsWith('.') ? node.className.split(' ').includes(selector.slice(1)) : node.tagName.toLowerCase() === selector); }
  walk() { return this.children.flatMap((node) => [node, ...node.walk()]); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 600 }; }
  focus() { this.ownerDocument.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}
function contentTestHarness(type, props = {}) {
  const win = new EventTarget(); win.getComputedStyle = () => ({ position: 'relative' }); win.AbortController = AbortController;
  const doc = { defaultView: win, createElement: (tag) => new ContentTestElement(tag, doc), createTextNode: (text) => Object.assign(new ContentTestElement('text', doc), { textContent: text }) };
  doc.body = new ContentTestElement('body', doc);
  const container = new ContentTestElement('div', doc); doc.body.append(container);
  const events = new Map(), changes = [], history = [];
  let record = createDrawing(type, { paneId: 'price', anchors: [{ time: 1, price: 1 }], props }).serialize();
  const emit = (name, detail) => events.get(name)?.forEach((callback) => callback(detail));
  const chart = { on(name, callback) { const list = events.get(name) || new Set(); list.add(callback); events.set(name, list); return () => list.delete(callback); }, drawings: {
    all: () => record ? [structuredClone(record)] : [],
    update: (id, patch) => { assert.equal(id, record.id); history.push(structuredClone(record)); Object.assign(record, structuredClone(patch)); emit('drawing:edited', { id }); },
    select: (id) => emit('drawing:selected', { id, ids: [id] }),
    undo: () => { record = history.pop(); emit('drawing:history', { action: 'undo' }); },
  } };
  const controller = installContentTools(chart, container, { onChange: (change) => changes.push(change), fetcher: async () => ({ ok: true, json: async () => ({ ok: true, url: postUrl, authorName: 'Example', fetchedAt: 1796300000, html: '<blockquote><p>Real quoted post</p></blockquote>' }) }) });
  return { doc, win, chart, container, controller, changes, events, emit, get record() { return record; }, card: () => container.querySelector('.content-drawing'), dialog: () => doc.body.querySelector('dialog') };
}
function contentTestEvent(node, name, data = {}) { const event = new Event(name, { cancelable: true }); Object.assign(event, data); node.dispatchEvent(event); return event; }

test('actual controller edits text, native undo restores it, and destruction cleans subscriptions', () => {
  const h = contentTestHarness('anchoredtext', { text: 'before' });
  assert.equal(h.card().querySelector('.content-prose').textContent, 'before');
  assert(h.controller.edit(h.record.id));
  h.dialog().querySelector('textarea').value = 'after';
  contentTestEvent(h.dialog().querySelector('form'), 'submit');
  assert.equal(h.record.props.text, 'after'); assert.equal(h.changes.length, 1); assert.equal(h.dialog(), undefined);
  h.chart.drawings.undo(); assert.equal(h.card().querySelector('.content-prose').textContent, 'before');
  h.controller.destroy(); assert.equal(h.container.children.length, 0);
  assert([...h.events.values()].every((set) => set.size === 0));
});

test('drag preview is transient, Escape cancels, and a completed drag commits once', () => {
  const h = contentTestHarness('anchorednote', { text: 'note' }), original = structuredClone(h.record.props.screenBox);
  contentTestEvent(h.card().querySelector('.content-drag'), 'pointerdown', { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  contentTestEvent(h.win, 'pointermove', { clientX: 200, clientY: 160, pointerId: 1 });
  assert.deepEqual(h.record.props.screenBox, original); assert.equal(h.changes.length, 0);
  contentTestEvent(h.win, 'keydown', { key: 'Escape' }); assert.equal(h.card().style.left, `${original.x * 100}%`);
  contentTestEvent(h.card().querySelector('.content-drag'), 'pointerdown', { button: 0, clientX: 100, clientY: 100, pointerId: 2 });
  contentTestEvent(h.win, 'pointermove', { clientX: 200, clientY: 160, pointerId: 2 });
  contentTestEvent(h.win, 'pointerup', { pointerId: 2 });
  assert.equal(h.record.props.screenBox.x, original.x + .1); assert.equal(h.record.props.screenBox.y, original.y + .1); assert.equal(h.changes.length, 1);
  h.controller.destroy();
});

test('native hidden and locked state govern content cards and their editors', () => {
  const h = contentTestHarness('table', sampleProps.table);
  assert(h.card().querySelector('table'));
  h.chart.drawings.update(h.record.id, { locked: true }); assert.equal(h.controller.edit(h.record.id), false);
  contentTestEvent(h.card().querySelector('.content-resize'), 'keydown', { key: 'ArrowRight' }); assert.equal(h.changes.length, 0);
  h.chart.drawings.update(h.record.id, { visible: false }); assert.equal(h.card(), undefined);
  h.controller.destroy();
});

test('only interactive placement opens an editor; linked/programmatic copies do not steal focus', async () => {
  const h = contentTestHarness('anchoredtext');
  h.emit('drawing:created', { id: h.record.id });
  await Promise.resolve(); assert.equal(h.dialog(), undefined);
  h.chart.drawings.getTool = () => 'anchoredtext';
  contentTestEvent(h.container, 'pointerdown', { clientX: 200, clientY: 120 });
  h.emit('drawing:created', { id: h.record.id });
  await Promise.resolve(); assert(h.dialog());
  assert.equal(h.record.props.screenBox.x, .2); assert.equal(h.record.props.screenBox.y, .2);
  h.controller.destroy();
});

test('pointer resize clamps within the chart and native undo restores its dimensions', () => {
  const h = contentTestHarness('image', sampleProps.image), previous = structuredClone(h.record.props.screenBox);
  contentTestEvent(h.card().querySelector('.content-resize'), 'pointerdown', { button: 0, clientX: 200, clientY: 200, pointerId: 5 });
  contentTestEvent(h.win, 'pointermove', { clientX: 10000, clientY: 10000, pointerId: 5 });
  contentTestEvent(h.win, 'pointerup', { pointerId: 5 });
  assert.equal(h.record.props.screenBox.x + h.record.props.screenBox.w, 1);
  assert.equal(h.record.props.screenBox.y + h.record.props.screenBox.h, 1);
  assert.equal(h.record.props.src, imageSource); assert.equal(h.changes.length, 1);
  h.chart.drawings.undo(); assert.deepEqual(h.record.props.screenBox, previous);
  h.controller.destroy();
});

test('table dialog writes real cells and its changed row count to native props', () => {
  const h = contentTestHarness('table', sampleProps.table); h.controller.edit(h.record.id);
  const editor = h.dialog().querySelector('.content-table-editor');
  const cell = editor.querySelector('input'); cell.value = 'changed'; contentTestEvent(cell, 'input');
  const rows = h.dialog().walk().filter((n) => n.tagName === 'INPUT' && n.type === 'number')[1];
  rows.value = '3'; contentTestEvent(rows, 'change');
  contentTestEvent(h.dialog().querySelector('form'), 'submit');
  assert.deepEqual(h.record.props.cells, [['changed', '数值'], ['样本', '123'], ['', '']]);
  h.controller.destroy();
});

test('X import controller saves genuine response, manual edits cannot retain official attribution', async () => {
  const h = contentTestHarness('xpost'); h.controller.edit(h.record.id);
  const dialog = h.dialog(); const url = dialog.walk().find((n) => n.type === 'url'); url.value = postUrl;
  contentTestEvent(dialog.querySelector('.content-load-post'), 'click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(dialog.querySelector('textarea').value, 'Real quoted post');
  dialog.querySelector('textarea').value = 'changed without source';
  contentTestEvent(dialog.querySelector('form'), 'submit'); assert.equal(h.changes.length, 0);
  const manual = dialog.walk().find((n) => n.type === 'checkbox'); manual.checked = true; contentTestEvent(manual, 'change');
  contentTestEvent(dialog.querySelector('form'), 'submit');
  assert.equal(h.record.props.source, 'manual'); assert.equal(h.record.props.text, 'changed without source'); assert.equal(h.record.props.fetchedAt, null);
  h.controller.destroy();
});
