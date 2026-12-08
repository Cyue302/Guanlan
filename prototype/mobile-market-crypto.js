// Browser equivalents used only by the mobile bundle of the shared providers.
// The hash algorithm remains the project's audited hash-wasm dependency.
import {createSHA256} from 'hash-wasm';
const hash = await createSHA256();
export function createHash(algorithm) {
  if(algorithm!=='sha256')throw Error('Unsupported mobile digest');
  let input='';
  return {update(value){input+=String(value);return this;},digest(encoding){if(encoding!=='hex')throw Error('Unsupported mobile digest encoding');return hash.init().update(input).digest('hex');}};
}
export function randomBytes(length) {
  const bytes=crypto.getRandomValues(new Uint8Array(length));
  return {toString(encoding){if(encoding!=='hex')throw Error('Unsupported random encoding');return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}};
}
