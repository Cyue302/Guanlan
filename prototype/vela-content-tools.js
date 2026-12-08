/** Local content drawings. The public Vela drawing record owns all persistent data;
 * a DOM layer supplies accessible rich-content editing and screen-relative geometry.
 * Image/text records stay local unless the user connects their personal sync server. X imports use the host's official-oEmbed proxy. */
import { ShapeDrawing, getDrawingType, registerDrawingType, registerDrawingAction } from '@luxalgo/vela/plugin';

export const CONTENT_TOOL_CATALOG = Object.freeze([
  { type: 'anchoredtext', label: '固定文字' }, { type: 'anchorednote', label: '固定笔记' },
  { type: 'table', label: '表格' }, { type: 'image', label: '图片' }, { type: 'xpost', label: 'X 帖子' },
].map((item) => Object.freeze({ ...item, group: 'annotations' })));
export const CONTENT_IMAGE_LIMITS = Object.freeze({ inputBytes: 2 * 1024 * 1024, storedBytes: 512 * 1024, pixels: 20000000, edge: 1280 });
const contentTypes = new Set(CONTENT_TOOL_CATALOG.map((item) => item.type));
const contentControllers = new WeakMap();
const contentIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h10M7 17h6"/></svg>';
const contentStyle = { lineColor: '#7ea6ec', lineWidth: 1, lineStyle: 'solid' };
const contentClamp = (value, min, max, fallback = min) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : fallback));
const contentString = (value, max = 8000) => typeof value === 'string' ? value.slice(0, max) : '';
let contentActionRegistered = false;
let contentActiveEditor = null;

export function contentNormalizeBox(box = {}, fallback = {}) {
  const w = contentClamp(box?.w, .08, 1, fallback.w ?? .34);
  const h = contentClamp(box?.h, .06, 1, fallback.h ?? .34);
  return { x: contentClamp(box?.x, 0, 1 - w, fallback.x ?? .08), y: contentClamp(box?.y, 0, 1 - h, fallback.y ?? .12), w, h };
}

export function contentResizeTable(cells, rows, columns) {
  const rowCount = Math.round(contentClamp(rows, 1, 20, 3));
  const columnCount = Math.round(contentClamp(columns, 1, 12, 3));
  return Array.from({ length: rowCount }, (_, r) => Array.from({ length: columnCount }, (_, c) => contentString(cells?.[r]?.[c], 300)));
}

export function contentNormalizeXUrl(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { throw new Error('请输入完整的 HTTPS X / Twitter 帖子链接。'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^(?:www\.)?(?:x\.com|twitter\.com)$/i.test(url.hostname)) throw new Error('仅支持 x.com 或 twitter.com 的 HTTPS 帖子链接。');
  const match = /^\/([a-zA-Z0-9_]{1,15})\/status\/(\d{1,30})\/?$/.exec(url.pathname);
  if (!match) throw new Error('链接须为 用户名/status/数字帖子编号。');
  return `https://x.com/${match[1]}/status/${match[2]}`;
}

function contentDecodeHTML(value) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, entity) => {
    if (entity[0] !== '#') return entities[entity.toLowerCase()] ?? all;
    const n = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '�';
  });
}

export function contentParseOEmbed(payload, requestedUrl) {
  if (!payload || payload.ok !== true) throw new Error(contentString(payload?.error?.message, 500) || '无法载入帖子。请稍后重试，或粘贴实际引用并标记手动来源。');
  const url = contentNormalizeXUrl(payload.url || requestedUrl);
  if (url !== contentNormalizeXUrl(requestedUrl)) throw new Error('接口返回的帖子链接与请求不一致。');
  // Extract text only. Neither this HTML nor any third-party script enters the DOM.
  const html = contentString(payload.html, 100000).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const quote = /<blockquote\b[^>]*>([\s\S]*?)<\/blockquote\s*>/i.exec(html)?.[1];
  const paragraph = quote && /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(quote)?.[1];
  const text = paragraph ? contentDecodeHTML(paragraph.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]*>/g, '')).trim() : '';
  if (!text) throw new Error('官方响应没有可显示的帖子正文。可以粘贴实际引用，来源将标为手动引用。');
  return { url, text: text.slice(0, 16000), authorName: contentString(payload.authorName, 200), source: 'official-oembed', fetchedAt: Number.isFinite(payload.fetchedAt) ? payload.fetchedAt : null };
}

export function contentValidateImageFile(file) {
  if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('请选择 PNG、JPEG、WebP 或 GIF 图片；不支持 SVG。');
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > CONTENT_IMAGE_LIMITS.inputBytes) throw new Error('图片须大于 0 且不超过 2 MB。');
  return true;
}

function contentValidImageSource(src) {
  return typeof src === 'string' && src.length <= Math.ceil(CONTENT_IMAGE_LIMITS.storedBytes * 4 / 3) + 100 && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(src);
}

export function contentNormalizeProps(type, input = {}) {
  const result = { screenBox: contentNormalizeBox(input.screenBox), fontSize: Math.round(contentClamp(input.fontSize, 10, 36, 14)) };
  if (type === 'anchoredtext') result.text = contentString(input.text, 8000);
  if (type === 'anchorednote') { result.title = contentString(input.title, 200); result.text = contentString(input.text, 16000); }
  if (type === 'table') {
    const rows = Array.isArray(input.cells) ? input.cells.length : 3;
    const cols = Array.isArray(input.cells?.[0]) ? input.cells[0].length : 3;
    result.cells = contentResizeTable(input.cells, rows, cols);
  }
  if (type === 'image') {
    result.src = contentValidImageSource(input.src) ? input.src : '';
    result.name = contentString(input.name, 200);
    result.imageWidth = Math.round(contentClamp(input.imageWidth, 1, CONTENT_IMAGE_LIMITS.edge, 1));
    result.imageHeight = Math.round(contentClamp(input.imageHeight, 1, CONTENT_IMAGE_LIMITS.edge, 1));
  }
  if (type === 'xpost') {
    try { result.url = contentNormalizeXUrl(input.url); } catch { result.url = ''; }
    result.text = contentString(input.text, 16000);
    result.authorName = contentString(input.authorName, 200);
    result.source = input.source === 'official-oembed' ? 'official-oembed' : 'manual';
    result.fetchedAt = result.source === 'official-oembed' && Number.isFinite(input.fetchedAt) ? input.fetchedAt : null;
  }
  return result;
}

export function registerContentTools() {
  for (const meta of CONTENT_TOOL_CATALOG) {
    if (getDrawingType(meta.type)) continue;
    class ContentDrawing extends ShapeDrawing {
      get type() { return meta.type; }
      defaultProps() { return contentNormalizeProps(meta.type); }
      anchorSchema() { return { min: 1, max: 1, slots: [{ role: 'position', free: 'both' }] }; }
      // DOM owns pixel interaction. Native body gestures must not move a fixed annotation.
      translateBody(_dt, _dp, original) { return original.map((point) => ({ ...point })); }
      handlePoints() { return []; }
      timeExtent() { return null; }
      priceRange() { return null; }
      shapes(ctx) {
        if (!ctx.pending) return [];
        const at = ctx.points[0];
        return at && at.every(Number.isFinite) ? [{ kind: 'marker', at, shape: 'circle', size: 6 }] : [];
      }
      schema() { return { fields: [] }; }
    }
    registerDrawingType({ ...meta, icon: contentIcon, defaultStyle: contentStyle, coversSeries: true, placementHint: '单击放置；编辑内容，拖动标题栏移动，拖动右下角缩放', create: (init) => new ContentDrawing(init) });
  }
  if (!contentActionRegistered) {
    registerDrawingAction({ id: 'workspace.content.edit', icon: 'edit', label: '编辑内容', surfaces: ['toolbar', 'settings', 'menu'], when: (drawing) => contentTypes.has(drawing.type), run: (ctx, drawing) => contentControllers.get(ctx.chart)?.edit(drawing.id) });
    contentActionRegistered = true;
  }
  return CONTENT_TOOL_CATALOG;
}

function contentElement(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function contentReadImage(file, doc) {
  contentValidateImageFile(file);
  const win = doc.defaultView;
  const objectUrl = win.URL.createObjectURL(file);
  const img = new win.Image();
  try {
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('无法解码这张图片。')); img.src = objectUrl; });
    if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > CONTENT_IMAGE_LIMITS.pixels) throw new Error('图片像素须不超过 2000 万。');
    let scale = Math.min(1, CONTENT_IMAGE_LIMITS.edge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = doc.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器无法处理图片。');
    for (let attempt = 0; attempt < 8; attempt += 1) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/webp', .85);
      if (contentValidImageSource(src)) return { src, name: contentString(file.name, 200), imageWidth: canvas.width, imageHeight: canvas.height };
      scale *= .72;
    }
    throw new Error('图片压缩后仍超过 512 KB，请选择较小的图片。');
  } finally { win.URL.revokeObjectURL(objectUrl); }
}

/** One controller per native chart. Install after ready; destroy before chart teardown.
 * Content props are part of native drawings.toJSON()/fromJSON() and native undo history. */
export function installContentTools(chart, container, { onChange = () => {}, embedEndpoint = '/api/embed/x-post', fetcher = globalThis.fetch?.bind(globalThis) } = {}) {
  registerContentTools();
  contentControllers.get(chart)?.destroy();
  const doc = container.ownerDocument, win = doc.defaultView;
  const overlay = contentElement(doc, 'div', 'content-drawing-layer');
  const originalPosition = container.style.position;
  if (win.getComputedStyle(container).position === 'static') container.style.position = 'relative';
  container.append(overlay);
  let destroyed = false, selectedId = null, lastPointer = null, activeDrag = null, editorClose = null;
  const disposers = [];
  const getDrawing = (id) => chart.drawings.all().find((item) => item.id === id && contentTypes.has(item.type));
  const commit = (id, props) => {
    const drawing = getDrawing(id);
    if (!drawing || drawing.locked) return;
    chart.drawings.update(id, { props: { ...drawing.props, ...contentNormalizeProps(drawing.type, props) } });
    onChange({ id, type: drawing.type });
  };
  const listen = (target, event, callback, options) => { target.addEventListener(event, callback, options); disposers.push(() => target.removeEventListener(event, callback, options)); };
  const follow = (event, callback) => { const unsubscribe = chart.on(event, callback); if (typeof unsubscribe === 'function') disposers.push(unsubscribe); };
  const placeBox = (card, box) => { card.style.left = `${box.x * 100}%`; card.style.top = `${box.y * 100}%`; card.style.width = `${box.w * 100}%`; card.style.height = `${box.h * 100}%`; };

  function moveBox(id, card, event, resize) {
    if (event.button !== 0) return;
    const drawing = getDrawing(id);
    if (!drawing || drawing.locked) return;
    event.preventDefault(); event.stopPropagation();
    chart.drawings.select(id);
    activeDrag?.cancel();
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const start = contentNormalizeBox(drawing.props?.screenBox);
    let next = start;
    const pointerId = event.pointerId;
    const handle = event.currentTarget;
    const finish = (save) => {
      win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); win.removeEventListener('pointercancel', cancel); win.removeEventListener('keydown', key, true);
      try { if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId); } catch { /* detached during chart disposal */ }
      activeDrag = null;
      if (save && JSON.stringify(start) !== JSON.stringify(next)) commit(id, { ...drawing.props, screenBox: next });
      else placeBox(card, start);
    };
    const move = (e) => {
      if (e.pointerId !== pointerId) return;
      const dx = (e.clientX - event.clientX) / rect.width, dy = (e.clientY - event.clientY) / rect.height;
      next = resize
        ? { ...start, w: contentClamp(start.w + dx, Math.min(1 - start.x, 100 / rect.width), 1 - start.x), h: contentClamp(start.h + dy, Math.min(1 - start.y, 60 / rect.height), 1 - start.y) }
        : { ...start, x: contentClamp(start.x + dx, 0, 1 - start.w), y: contentClamp(start.y + dy, 0, 1 - start.h) };
      placeBox(card, next);
    };
    const up = (e) => { if (e.pointerId === pointerId) finish(true); };
    const cancel = (e) => { if (!e || e.pointerId === pointerId) finish(false); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } };
    activeDrag = { cancel: () => cancel() };
    handle.setPointerCapture?.(pointerId);
    win.addEventListener('pointermove', move); win.addEventListener('pointerup', up); win.addEventListener('pointercancel', cancel); win.addEventListener('keydown', key, true);
  }

  function keyboardBox(id, event, resize) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const drawing = getDrawing(id);
    if (!drawing || drawing.locked) return;
    event.preventDefault(); event.stopPropagation();
    const rect = overlay.getBoundingClientRect(), box = contentNormalizeBox(drawing.props?.screenBox), amount = event.shiftKey ? 10 : 1;
    const dx = (event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0) / Math.max(1, rect.width);
    const dy = (event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0) / Math.max(1, rect.height);
    const next = resize ? { ...box, w: Math.min(1 - box.x, box.w + dx), h: Math.min(1 - box.y, box.h + dy) } : { ...box, x: box.x + dx, y: box.y + dy };
    commit(id, { ...drawing.props, screenBox: contentNormalizeBox(next) });
    // Rendering replaces the node; keep keyboard focus usable after each step.
    const updated = [...overlay.children].find((node) => node.dataset.drawingId === id);
    updated?.querySelector(resize ? '.content-resize' : '.content-drag')?.focus();
  }

  function render() {
    if (destroyed || activeDrag) return;
    overlay.replaceChildren();
    for (const drawing of chart.drawings.all()) {
      if (!contentTypes.has(drawing.type) || drawing.visible === false) continue;
      const props = contentNormalizeProps(drawing.type, drawing.props);
      const label = CONTENT_TOOL_CATALOG.find((item) => item.type === drawing.type).label;
      const card = contentElement(doc, 'section', `content-drawing content-${drawing.type}`);
      card.dataset.drawingId = drawing.id; card.dataset.locked = String(Boolean(drawing.locked)); card.classList.toggle('is-selected', selectedId === drawing.id);
      card.setAttribute('aria-label', label); card.style.zIndex = String(Math.max(0, Math.round(drawing.zIndex || 0))); card.style.fontSize = `${props.fontSize}px`;
      placeBox(card, props.screenBox);
      const head = contentElement(doc, 'header', 'content-card-head');
      const drag = contentElement(doc, 'button', 'content-drag', label + (drawing.locked ? ' · 已锁定' : ''));
      drag.type = 'button'; drag.title = '拖动移动；方向键微调，Shift 加速'; drag.setAttribute('aria-label', `${label}：移动位置`);
      drag.addEventListener('pointerdown', (e) => moveBox(drawing.id, card, e, false));
      drag.addEventListener('keydown', (e) => keyboardBox(drawing.id, e, false));
      const editButton = contentElement(doc, 'button', 'content-edit', '编辑'); editButton.type = 'button'; editButton.disabled = Boolean(drawing.locked); editButton.addEventListener('click', (e) => { e.stopPropagation(); edit(drawing.id); });
      head.append(drag, editButton);
      const body = contentElement(doc, 'div', 'content-card-body');
      if (drawing.type === 'table') {
        const table = contentElement(doc, 'table', 'content-table');
        for (const row of props.cells) { const tr = doc.createElement('tr'); for (const value of row) tr.append(contentElement(doc, 'td', '', value || '\u00a0')); table.append(tr); }
        body.append(table);
      } else if (drawing.type === 'image') {
        if (props.src) { const img = contentElement(doc, 'img', 'content-local-image'); img.src = props.src; img.alt = props.name || '本地图片'; img.draggable = false; body.append(img); }
        else body.textContent = '尚未选择本地图片';
      } else {
        if (drawing.type === 'anchorednote') body.append(contentElement(doc, 'strong', 'content-note-title', props.title));
        body.append(contentElement(doc, 'div', 'content-prose', props.text || '尚无内容'));
        if (drawing.type === 'xpost') {
          const source = contentElement(doc, 'div', 'content-source', props.source === 'official-oembed' ? `X 官方嵌入 · ${props.authorName || '作者未提供'}` : '手动引用（未核验）');
          if (props.fetchedAt) source.append(contentElement(doc, 'div', '', `获取时间：${new Date(props.fetchedAt * 1000).toLocaleString()}`));
          if (props.url) { const link = contentElement(doc, 'a', '', '打开原帖'); link.href = props.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; source.append(link); }
          body.append(source);
        }
      }
      const resize = contentElement(doc, 'button', 'content-resize', '◢'); resize.type = 'button'; resize.disabled = Boolean(drawing.locked); resize.setAttribute('aria-label', `${label}：调整大小`); resize.title = '拖动缩放；方向键微调';
      resize.addEventListener('pointerdown', (e) => moveBox(drawing.id, card, e, true)); resize.addEventListener('keydown', (e) => keyboardBox(drawing.id, e, true));
      card.addEventListener('pointerdown', (e) => { e.stopPropagation(); chart.drawings.select(drawing.id); });
      card.addEventListener('dblclick', (e) => { if (!e.target.closest('a,button')) { e.stopPropagation(); edit(drawing.id); } });
      card.append(head, body, resize); overlay.append(card);
    }
  }

  function edit(id) {
    const drawing = getDrawing(id);
    if (destroyed || !drawing || drawing.locked) return false;
    contentActiveEditor?.();
    chart.drawings.select(id);
    const draft = contentNormalizeProps(drawing.type, drawing.props);
    const dialog = contentElement(doc, 'dialog', 'content-editor');
    const form = contentElement(doc, 'form', 'content-editor-form'); form.method = 'dialog';
    const label = CONTENT_TOOL_CATALOG.find((item) => item.type === drawing.type).label;
    const heading = contentElement(doc, 'h2', '', `编辑${label}`); dialog.setAttribute('aria-label', `编辑${label}`);
    const controls = contentElement(doc, 'div', 'content-editor-controls');
    const status = contentElement(doc, 'p', 'content-editor-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    let aborted = false, request = null, imageVersion = 0, imageBusy = false, xLoaded = null;
    const restoreFocus = doc.activeElement;
    const close = () => { if (aborted) return; aborted = true; request?.abort(); imageVersion += 1; dialog.close?.(); dialog.remove(); if (contentActiveEditor === close) contentActiveEditor = null; if (editorClose === close) editorClose = null; restoreFocus?.isConnected && restoreFocus.focus?.(); };
    contentActiveEditor = close; editorClose = close;
    const field = (caption, tag = 'input', value = '', max = 16000) => {
      const wrapper = contentElement(doc, 'label', 'content-field'); wrapper.append(contentElement(doc, 'span', '', caption));
      const input = contentElement(doc, tag); input.value = value; input.maxLength = max; wrapper.append(input); controls.append(wrapper); return input;
    };
    const font = field('字号', 'input', draft.fontSize); font.type = 'number'; font.min = '10'; font.max = '36';
    let textInput, titleInput, xUrl, xText, xManual;
    if (drawing.type === 'anchoredtext' || drawing.type === 'anchorednote') {
      if (drawing.type === 'anchorednote') titleInput = field('标题', 'input', draft.title, 200);
      textInput = field('正文', 'textarea', draft.text, drawing.type === 'anchoredtext' ? 8000 : 16000);
    }
    if (drawing.type === 'table') {
      const rowCount = field('行数（1–20）', 'input', draft.cells.length); rowCount.type = 'number'; rowCount.min = '1'; rowCount.max = '20';
      const colCount = field('列数（1–12）', 'input', draft.cells[0].length); colCount.type = 'number'; colCount.min = '1'; colCount.max = '12';
      controls.append(contentElement(doc, 'p', 'content-help', '缩减行列会删除末尾单元格；保存后可撤销。'));
      const grid = contentElement(doc, 'div', 'content-table-editor'); controls.append(grid);
      const renderCells = () => {
        grid.replaceChildren();
        const table = doc.createElement('table');
        draft.cells.forEach((row, r) => { const tr = doc.createElement('tr'); row.forEach((value, c) => { const td = doc.createElement('td'), input = doc.createElement('input'); input.value = value; input.maxLength = 300; input.setAttribute('aria-label', `第 ${r + 1} 行，第 ${c + 1} 列`); input.addEventListener('input', () => { draft.cells[r][c] = input.value; }); td.append(input); tr.append(td); }); table.append(tr); });
        grid.append(table);
      };
      const resize = () => { draft.cells = contentResizeTable(draft.cells, rowCount.value, colCount.value); rowCount.value = draft.cells.length; colCount.value = draft.cells[0].length; renderCells(); };
      rowCount.addEventListener('change', resize); colCount.addEventListener('change', resize); renderCells();
    }
    if (drawing.type === 'image') {
      const input = field('本地图片（最大 2 MB）'); input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/gif'; input.removeAttribute('maxlength');
      controls.append(contentElement(doc, 'p', 'content-help', '图片只存于本地绘图数据，最长边缩至 1280 像素、压缩至 512 KB；动画保存为静态帧。'));
      const preview = contentElement(doc, 'img', 'content-image-preview'); preview.alt = '已选择的本地图片'; if (draft.src) preview.src = draft.src; controls.append(preview);
      input.addEventListener('change', async () => {
        const file = input.files?.[0]; if (!file) return;
        const version = ++imageVersion; imageBusy = true; status.textContent = '正在本地处理图片…';
        try { const image = await contentReadImage(file, doc); if (aborted || version !== imageVersion) return; Object.assign(draft, image); preview.src = image.src; status.textContent = `已处理：${image.imageWidth} × ${image.imageHeight} 像素`; }
        catch (error) { if (!aborted && version === imageVersion) status.textContent = error.message; }
        finally { if (version === imageVersion) imageBusy = false; }
      });
    }
    if (drawing.type === 'xpost') {
      xUrl = field('X / Twitter 帖子链接', 'input', draft.url, 500); xUrl.type = 'url'; xUrl.placeholder = 'https://x.com/用户名/status/编号';
      const load = contentElement(doc, 'button', 'content-load-post', '载入真实帖子'); load.type = 'button'; controls.append(load);
      xText = field('帖子正文 / 实际引用', 'textarea', draft.text);
      const manualLabel = contentElement(doc, 'label', 'content-manual-source'); xManual = doc.createElement('input'); xManual.type = 'checkbox'; xManual.checked = draft.source !== 'official-oembed'; manualLabel.append(xManual, doc.createTextNode('手动引用（未核验）：正文由我粘贴')); controls.append(manualLabel);
      xLoaded = draft.source === 'official-oembed' && draft.url && draft.text ? { url: draft.url, text: draft.text, authorName: draft.authorName, source: draft.source, fetchedAt: draft.fetchedAt } : null;
      xText.readOnly = !xManual.checked;
      xManual.addEventListener('change', () => { xText.readOnly = !xManual.checked; });
      xUrl.addEventListener('input', () => { request?.abort(); xLoaded = null; load.disabled = false; status.textContent = ''; });
      load.addEventListener('click', async () => {
        request?.abort();
        let url;
        try { url = contentNormalizeXUrl(xUrl.value); } catch (error) { status.textContent = error.message; return; }
        if (!fetcher) { status.textContent = '当前环境无法载入网络内容；可勾选手动引用并粘贴实际正文。'; return; }
        const current = new win.AbortController(); request = current; load.disabled = true; status.textContent = '正在载入官方嵌入正文…';
        try {
          const response = await fetcher(`${embedEndpoint}?url=${encodeURIComponent(url)}`, { signal: current.signal, headers: { Accept: 'application/json' } });
          let payload; try { payload = await response.json(); } catch { throw new Error('帖子接口未返回有效 JSON；请通过本地服务器打开页面。'); }
          if (aborted || request !== current || current.signal.aborted) return;
          if (!response.ok && payload?.ok !== false) throw new Error(`帖子载入失败（HTTP ${response.status}）。`);
          xLoaded = contentParseOEmbed(payload, url); xText.value = xLoaded.text; xText.readOnly = true; xManual.checked = false; xUrl.value = xLoaded.url; status.textContent = `已载入官方嵌入正文${xLoaded.authorName ? ` · ${xLoaded.authorName}` : ''}`;
        } catch (error) { if (!aborted && request === current && !current.signal.aborted) { xLoaded = null; status.textContent = `${error.message} 可勾选“手动引用”粘贴实际正文。`; } }
        finally { if (!aborted && request === current) load.disabled = false; }
      });
    }
    const footer = contentElement(doc, 'footer', 'content-editor-footer');
    const cancel = contentElement(doc, 'button', '', '取消'); cancel.type = 'button'; cancel.addEventListener('click', close);
    const save = contentElement(doc, 'button', 'content-save', '保存'); save.type = 'submit'; footer.append(cancel, save);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      try {
        if (!getDrawing(id)) throw new Error('此绘图已被删除。');
        if (getDrawing(id).locked) throw new Error('此绘图已锁定，无法保存编辑。');
        draft.fontSize = Number(font.value);
        if (titleInput) draft.title = titleInput.value;
        if (textInput) draft.text = textInput.value;
        if (drawing.type === 'image' && (imageBusy || !draft.src)) throw new Error(imageBusy ? '请等待图片处理完成。' : '请先选择一张有效的本地图片。');
        if (drawing.type === 'xpost') {
          const url = contentNormalizeXUrl(xUrl.value);
          if (xManual.checked) { if (!xText.value.trim()) throw new Error('请粘贴实际引用正文。'); Object.assign(draft, { url, text: xText.value.trim(), authorName: '', source: 'manual', fetchedAt: null }); }
          else { if (!xLoaded || xLoaded.url !== url || xLoaded.text !== xText.value) throw new Error('请先载入此帖子的实际内容，或勾选手动引用。'); Object.assign(draft, xLoaded); }
        }
        commit(id, draft); close();
      } catch (error) { status.textContent = error.message; }
    });
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
    form.append(heading, controls, status, footer); dialog.append(form); doc.body.append(dialog); dialog.showModal();
    return true;
  }

  listen(container, 'pointerdown', (event) => {
    if (overlay.contains(event.target)) return;
    const rect = overlay.getBoundingClientRect();
    lastPointer = { x: (event.clientX - rect.left) / Math.max(1, rect.width), y: (event.clientY - rect.top) / Math.max(1, rect.height), time: Date.now(), type: chart.drawings.getTool?.() };
  }, true);
  listen(overlay, 'wheel', (event) => event.stopPropagation(), { passive: true });
  follow('drawing:created', ({ id }) => {
    const drawing = getDrawing(id); if (!drawing) return;
    const interactive = lastPointer?.type === drawing.type && Date.now() - lastPointer.time < 1000;
    if (interactive) {
      const props = contentNormalizeProps(drawing.type, drawing.props);
      commit(id, { ...props, screenBox: contentNormalizeBox({ ...props.screenBox, x: lastPointer.x, y: lastPointer.y }) });
      lastPointer = null;
    }
    render();
    // Linked-chart copies, undo restores and programmatic imports must not steal focus.
    if (interactive) queueMicrotask(() => { if (!destroyed) edit(id); });
  });
  for (const event of ['drawing:edited', 'drawing:removed', 'drawing:history', 'drawing:replaced', 'drawing:groups']) follow(event, () => { activeDrag?.cancel(); render(); });
  follow('drawing:selected', ({ id }) => { selectedId = id; for (const node of overlay.children) node.classList.toggle('is-selected', node.dataset.drawingId === id); });
  const controller = {
    edit,
    destroy() {
      if (destroyed) return;
      destroyed = true; activeDrag?.cancel(); editorClose?.(); disposers.forEach((dispose) => dispose()); overlay.remove(); container.style.position = originalPosition;
      if (contentControllers.get(chart) === controller) contentControllers.delete(chart);
    },
  };
  contentControllers.set(chart, controller); render(); return controller;
}
