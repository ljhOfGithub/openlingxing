import { Buffer } from 'buffer';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from './crypto.ts';
import type { Context } from 'hono';
export const SESSION_COOKIE='olx_session';
export const SESSION_DAYS=7;
let cookie='';
// 浏览器 Response 隐藏 Set-Cookie；仅在模拟 Worker 内传递会话，不向网络写 Cookie。
export function getBrowserCookie(){return cookie;}
export function restoreBrowserCookie(value:string){cookie=value;}
export function setSessionCookie(_c:Context,token:string,_maxAgeDays=SESSION_DAYS){cookie=`${SESSION_COOKIE}=${token}`;}
export function clearSessionCookie(_c:Context){cookie='';}
export function readCookie(c:Context,name:string){
  for(const part of (c.req.header('cookie')??'').split(';')){const [key,...value]=part.trim().split('=');if(key===name)return decodeURIComponent(value.join('='));}
  return undefined;
}
export function hashPassword(password:string){const salt=randomBytes(16).toString('hex');return `${salt}:${scryptSync(password,salt,64).toString('hex')}`;}
export function verifyPassword(password:string,stored:string|null|undefined){
  if(!stored)return false;const [salt,hash]=stored.split(':');if(!salt||!hash)return false;
  const candidate=scryptSync(password,salt,64);const expected=Buffer.from(hash,'hex');return candidate.length===expected.length&&timingSafeEqual(candidate,expected);
}
export function sha256(value:string){return createHash('sha256').update(value).digest('hex') as string;}
export function randomToken(bytes=32){return randomBytes(bytes).toString('base64url');}
export function newId(prefix:string){return `${prefix}_${randomBytes(9).toString('hex')}`;}
