import { timingSafeEqual } from 'node:crypto';
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export function videoId(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500) throw new ApiError(400,'INVALID_URL','URL o ID inválido.');
  if (/^[\w-]{11}$/.test(value)) return value;
  let u: URL;
  try { u = new URL(value); } catch { throw new ApiError(400,'INVALID_URL','URL de YouTube inválida.'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw new ApiError(400,'INVALID_URL','Solo HTTPS de YouTube.');
  let id: string | null = null;
  if (u.hostname === 'youtu.be') id = /^\/([\w-]{11})\/?$/.exec(u.pathname)?.[1] ?? null;
  if (['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname)) {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else id = /^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/.exec(u.pathname)?.[1] ?? null;
  }
  if (!id || !/^[\w-]{11}$/.test(id)) throw new ApiError(400,'INVALID_URL','Solo videos individuales de YouTube.');
  return id;
}
export function equalSecret(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x,y);
}
export function integer(name: string, fallback: number, min: number, max: number) {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error('Configuración inválida: '+name);
  return n;
}
