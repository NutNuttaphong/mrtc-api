import { Request, Response } from 'express';

export const AUTH_COOKIE_NAME = 'mrtc_access_token';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function extractCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      const rawVal = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

export function setAuthCookie(res: Response, token: string): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: ONE_DAY_MS,
  });
}

export function clearAuthCookie(res: Response): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  });
}

export interface RequestAuditMeta {
  ipAddress?: string;
  userAgent?: string;
}

export function extractRequestMeta(req?: Request): RequestAuditMeta {
  if (!req) return {};
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]) ||
    req.ip ||
    req.socket?.remoteAddress;
  const ua = req.headers['user-agent'];
  return {
    ipAddress: rawIp ? String(rawIp).trim().slice(0, 64) : undefined,
    userAgent: typeof ua === 'string' ? ua.slice(0, 255) : undefined,
  };
}
