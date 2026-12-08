export const IDLE_LOCK_MINUTES=[5,15,30,60,0];
export const DEFAULT_IDLE_LOCK_MINUTES=15;
export function idleLockMinutes(value){
  if(!IDLE_LOCK_MINUTES.includes(value))throw new Error('自动锁定时间只能为 5、15、30、60 分钟或永不');
  return value;
}
export function idleExpired(lastActivity,now,minutes=DEFAULT_IDLE_LOCK_MINUTES){
  return minutes!==0&&now-lastActivity>=idleLockMinutes(minutes)*60000;
}
