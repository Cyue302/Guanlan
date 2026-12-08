import {languagePreference,saveLanguage} from './i18n.js';
import {flushBeforeClose} from './account-actions.js';
import {flushAccountStorage} from './account-storage.js';
import {accountStorage as localStorage} from './account-storage.js';
export const THEME_STORAGE_KEY = 'research.terminal.theme.v1';
export const THEME_DEFAULTS = Object.freeze({
  dark: { background:'#131722', text:'#d1d4dc', grid:'#1f2430', accent:'#7bd9b6', up:'#089981', down:'#f23645' },
  light: { background:'#ffffff', text:'#131722', grid:'#eff1f5', accent:'#087f73', up:'#089981', down:'#f23645' },
});
const copy = value => JSON.parse(JSON.stringify(value));
export function normalizeTheme(value) {
  const result = { version:1, mode:['light','dark','system'].includes(value?.mode)?value.mode:'dark', colors:copy(THEME_DEFAULTS) };
  for (const mode of ['light','dark']) for (const key of Object.keys(THEME_DEFAULTS[mode])) {
    const color = value?.colors?.[mode]?.[key];
    if (typeof color==='string' && /^#[0-9a-f]{6}$/i.test(color)) {
      const lower=color.toLowerCase();
      result.colors[mode][key]=lower;
    }
  }
  return result;
}
function mix(a,b,weight) { return '#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-weight)+parseInt(b.slice(i,i+2),16)*weight).toString(16).padStart(2,'0')).join(''); }
export function resolveThemeSettings(value, systemDark = false) {
  const settings=normalizeTheme(value), mode=settings.mode==='system'?(systemDark?'dark':'light'):settings.mode;
  const colors=settings.colors[mode];
  const luminance=[1,3,5].map(i=>parseInt(colors.accent.slice(i,i+2),16)/255).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
  return { settings, mode, colors, variables:{
    '--bg':colors.background, '--surface':mix(colors.background,colors.text,.035), '--panel':mix(colors.background,colors.text,.05), '--raised':mix(colors.background,colors.text,.09),
    '--text':colors.text, '--muted':mix(colors.background,colors.text,.70), '--dim':mix(colors.background,colors.text,.57), '--line':mix(colors.background,colors.text,.18), '--line-soft':colors.grid,
    '--mint':colors.accent,'--mint-bg':mix(colors.background,colors.accent,.16),'--on-accent':luminance>.58?'#102219':'#ffffff','--up':colors.up,'--red':colors.down,
    '--gold':mode==='light'?'#946200':'#e6c57f','--blue':mode==='light'?'#305ca5':'#80a4e8',
  }};
}
let active=resolveThemeSettings(null);
export const getThemeSnapshot=()=>copy(active);
export function getChartTheme() {
  const {colors,variables}=active;
  return {background:colors.background,textColor:colors.text,gridColor:colors.grid,borderColor:variables['--line'],upColor:colors.up,downColor:colors.down,fontFamily:'-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'};
}
export class ThemeController {
  constructor({storage=localStorage,root=globalThis.document?.documentElement,media=globalThis.matchMedia?.('(prefers-color-scheme: dark)'),onChange=()=>{}}={}) {
    this.storage=storage;this.root=root;this.media=media;this.onChange=onChange;
    let stored;try{stored=JSON.parse(storage?.getItem(THEME_STORAGE_KEY));}catch{}
    this.settings=normalizeTheme(stored);
    this.systemListener=()=>{if(this.settings.mode==='system')this.apply();};
    this.storageListener=e=>{if(e.key===THEME_STORAGE_KEY){try{this.settings=normalizeTheme(JSON.parse(e.newValue));this.apply();}catch{}}};
    media?.addEventListener?.('change',this.systemListener);globalThis.addEventListener?.('storage',this.storageListener);
    this.apply();
  }
  apply(){
    active=resolveThemeSettings(this.settings,Boolean(this.media?.matches));
    if(this.root){this.root.dataset.theme=active.mode;this.root.style.colorScheme=active.mode;for(const [key,value] of Object.entries(active.variables))this.root.style.setProperty(key,value);}
    this.onChange(getThemeSnapshot());return getThemeSnapshot();
  }
  save(next){
    const settings=normalizeTheme(next);let saved=true;
    try{if(!this.storage)throw Error();this.storage.setItem(THEME_STORAGE_KEY,JSON.stringify(settings));}catch{saved=false;}
    this.settings=settings;this.apply();return saved;
  }
  toggle(){
    const current=resolveThemeSettings(this.settings,Boolean(this.media?.matches)).mode;
    return this.save({...this.settings,mode:current==='light'?'dark':'light'});
  }
  destroy(){this.media?.removeEventListener?.('change',this.systemListener);globalThis.removeEventListener?.('storage',this.storageListener);}
}
export function mountThemeSettings(container,controller){
  container.innerHTML=`<div class="settings-form language-settings"><label>语言 / Language<select id="ui-language"><option value="system">跟随系统 / System</option><option value="zh-CN">简体中文</option><option value="en">English</option></select></label><p class="settings-hint">保存后重新加载界面，绘图和笔记保留。</p><p class="language-status" role="status"></p></div><form class="settings-form" id="theme-form"><label>外观<select name="mode" aria-label="外观模式"><option value="dark">暗色</option><option value="light">亮色</option><option value="system">跟随系统</option></select></label><label>编辑配色<select name="palette" aria-label="编辑配色"><option value="dark">暗色配色</option><option value="light">亮色配色</option></select></label><div class="theme-colors"></div><p class="settings-hint">配色应用于界面、图表和涨跌颜色；亮暗配色分别保存。</p><div class="settings-actions"><button type="button" class="secondary-button" data-theme-reset>恢复此配色</button><button type="submit" class="primary-button">应用并保存</button></div><p class="settings-status" role="status"></p></form>`;
  const language=container.querySelector('#ui-language');language.value=languagePreference();language.onchange=async()=>{language.disabled=true;try{if(!await flushBeforeClose())throw Error('工作区尚未保存');saveLanguage(language.value);await flushAccountStorage();location.reload();}catch(error){container.querySelector('.language-status').textContent=error.message;language.disabled=false;}};
  const form=container.querySelector('form'),mode=form.elements.mode,palette=form.elements.palette,status=form.querySelector('[role=status]');
  let draft=copy(controller.settings);mode.value=draft.mode;palette.value=getThemeSnapshot().mode;
  const labels={accent:'主题色',background:'背景',text:'文字',grid:'图表网格',up:'上涨',down:'下跌'};
  function renderColors(){form.querySelector('.theme-colors').innerHTML=Object.entries(labels).map(([key,label])=>`<label>${label}<input type="color" name="color-${key}" aria-label="${label}颜色" value="${draft.colors[palette.value][key]}"/></label>`).join('');}
  form.addEventListener('input',e=>{if(e.target.name.startsWith('color-'))draft.colors[palette.value][e.target.name.slice(6)]=e.target.value;status.textContent='有未应用更改';});
  palette.onchange=renderColors;
  mode.onchange=()=>{draft.mode=mode.value;palette.value=mode.value==='system'?(controller.media?.matches?'dark':'light'):mode.value;renderColors();};
  form.querySelector('[data-theme-reset]').onclick=()=>{draft.colors[palette.value]=copy(THEME_DEFAULTS[palette.value]);renderColors();status.textContent='恢复了默认配色，点击应用并保存生效';};
  form.onsubmit=e=>{e.preventDefault();draft.mode=mode.value;const saved=controller.save(draft);status.textContent=saved?`已保存 · 当前${getThemeSnapshot().mode==='dark'?'暗色':'亮色'}`:'已应用，但本地存储失败，刷新后可能丢失';};
  renderColors();
}
