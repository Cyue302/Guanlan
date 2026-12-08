let handlers={};
export function configureAccountActions(value){handlers=value;}
export const bindAccountSave=(fn,flush)=>handlers.bindSave?.(fn,flush);
export const lockAccount=()=>handlers.lock?.();
export const flushBeforeClose=()=>handlers.flush?.()??Promise.resolve(true);

export const getIdleTimeout=()=>handlers.getIdleTimeout?.()??15;
export const setIdleTimeout=value=>handlers.setIdleTimeout?.(value)??Promise.reject(Error('账户尚未初始化'));
