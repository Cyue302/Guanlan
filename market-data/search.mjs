import {createSymbolSearchService as createCore} from './search-core.mjs';
import {customSources} from './custom-sources.mjs';
export {parseTradingViewSearch,parseYahooSearch} from './search-core.mjs';
export const createSymbolSearchService=(options={})=>createCore({custom:customSources,...options});
export const symbolSearch=createSymbolSearchService();
