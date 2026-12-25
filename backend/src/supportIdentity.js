import { createHash, randomBytes } from 'node:crypto';
import { stringifySetCookie } from 'cookie';
import { createAuthentication } from './authentication.js';
import { createSessionService } from './sessions.js';
import { failSupport } from './supportService.js';

export const SUPPORT_GUEST_COOKIE = 'sulina_support_guest';
export const SUPPORT_GUEST_TTL_SECONDS = 86400;
export const hashSupportToken = token => createHash('sha256').update(token).digest('hex');

function guestToken(req) {
  const header = req.get('Cookie');
  if (!header) return null;
  if (header.length > 8192) failSupport(401, 'INVALID_SUPPORT_COOKIE', 'Invalid support cookie.');
  const matches = header.split(';').map(part => part.trim()).filter(part => part.split('=')[0] === SUPPORT_GUEST_COOKIE);
  if (!matches.length) return null;
  if (matches.length !== 1) failSupport(401, 'INVALID_SUPPORT_COOKIE', 'Invalid support cookie.');
  const value = matches[0].slice(SUPPORT_GUEST_COOKIE.length + 1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(value) || Buffer.from(value, 'base64url').toString('base64url') !== value) {
    failSupport(401, 'INVALID_SUPPORT_COOKIE', 'Invalid support cookie.');
  }
  return value;
}

export function createSupportIdentity(db, config) {
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  const auth = createAuthentication(sessions, config);
  const cookieOptions = { name: SUPPORT_GUEST_COOKIE, path: '/', httpOnly: true, sameSite: 'lax', secure: config.secure };
  function sessionToken(req) {
    try { return auth.readSessionToken(req); } catch {
      failSupport(401, 'AUTHENTICATION_REQUIRED', 'Please sign in again.');
    }
  }
  async function resolve(req, { createGuest = false } = {}) {
    const token = sessionToken(req);
    if (token) {
      const user = await sessions.resolveSession(token);
      if (!user) failSupport(401, 'AUTHENTICATION_REQUIRED', 'Please sign in again.');
      if (!['CUSTOMER', 'SUPPORT_AGENT'].includes(user.role)) {
        failSupport(403, 'SUPPORT_ROLE_REQUIRED', 'This account cannot access support.');
      }
      return { actor: { kind: user.role, id: user.id }, streamKey: 'session:' + hashSupportToken(token) };
    }
    const oldToken = guestToken(req);
    if (oldToken) {
      const tokenHash = hashSupportToken(oldToken);
      const guest = await db.supportGuest.findFirst({
        where: { tokenHash, revokedAt: null, expiresAt: { gt: new Date() } },
      });
      if (guest) return { actor: { kind: 'GUEST', tokenHash }, streamKey: 'guest:' + tokenHash, expiresAt: guest.expiresAt };
    }
    if (!createGuest) failSupport(401, 'SUPPORT_IDENTITY_EXPIRED', 'Start a support session to continue.');
    const nextToken = randomBytes(32).toString('base64url');
    const tokenHash = hashSupportToken(nextToken);
    const expiresAt = new Date(Date.now() + SUPPORT_GUEST_TTL_SECONDS * 1000);
    await db.supportGuest.create({ data: { tokenHash, expiresAt } });
    return {
      actor: { kind: 'GUEST', tokenHash }, streamKey: 'guest:' + tokenHash, expiresAt,
      cookie: stringifySetCookie({ ...cookieOptions, value: nextToken, expires: expiresAt, maxAge: SUPPORT_GUEST_TTL_SECONDS }),
    };
  }
  async function reset(req, res) {
    const keys = [];
    let token, guest;
    try { token = auth.readSessionToken(req); } catch { /* Credential login may replace a malformed cookie. */ }
    if (token) {
      // Other server processes must also stop streams using the replaced session.
      await sessions.revokeSession(token);
      keys.push('session:' + hashSupportToken(token));
    }
    try { guest = guestToken(req); } catch { /* Clear malformed support cookies without blocking login. */ }
    if (guest) {
      const tokenHash = hashSupportToken(guest);
      await db.supportGuest.updateMany({ where: { tokenHash, revokedAt: null }, data: { revokedAt: new Date() } });
      keys.push('guest:' + tokenHash);
    }
    if (req.get('Cookie')?.includes(SUPPORT_GUEST_COOKIE)) res.append('Set-Cookie', stringifySetCookie({
      ...cookieOptions, value: '', expires: new Date(0), maxAge: 0,
    }));
    return keys;
  }
  return { resolve, reset };
}
