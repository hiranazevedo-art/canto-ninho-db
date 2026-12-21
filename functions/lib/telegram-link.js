import {toHex} from '../api/_security.js';

export const linkHash = async value =>
 toHex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));
export const randomHex = size => toHex(crypto.getRandomValues(new Uint8Array(size)));
export function telegramBotName(env){
 const name=env.TELEGRAM_BOT_USERNAME;
 return typeof name==='string'&&/^[a-z0-9_]{5,32}$/i.test(name)?name:null;
}
