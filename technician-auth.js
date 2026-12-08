import express from 'express';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
const lifetime = 8 * 60 * 60 * 1000;

export function installTechnicianAuth(app, localPath) {
  const prefix = process.env.ASSET_BASE_PATH || '';
  const sessions = new Map();
  const cookieName = 'asset_technician';
  const options = { path: prefix + '/', httpOnly: true, secure: Boolean(prefix) || process.env.NODE_ENV === 'production', sameSite: 'strict' };
  const token = req => req.headers.cookie?.split(/;\s*/).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const cleanup = setInterval(() => {
    for (const [id, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(id);
  }, 60_000);
  cleanup.unref();

  app.post('/session/login', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { username, password } = req.body || {};
    if (!req.is('application/json') || typeof username !== 'string' || typeof password !== 'string' || password.length > 256) return res.sendStatus(400);
    const [salt, hex] = (process.env.TECH_PASSWORD_HASH || '').split(':');
    if (!salt || !/^[0-9a-f]{64}$/.test(hex || '')) return res.sendStatus(503);
    const key = await derive(password, salt, 32);
    if (!timingSafeEqual(key, Buffer.from(hex, 'hex')) || username !== 'technician') return res.sendStatus(401);
    sessions.delete(token(req));
    const id = randomBytes(32).toString('hex');
    sessions.set(id, Date.now() + lifetime);
    res.cookie(cookieName, id, { ...options, maxAge: lifetime }).sendStatus(204);
  });
  app.post('/session/logout', (req, res) => {
    sessions.delete(token(req));
    res.clearCookie(cookieName, options).redirect(303, prefix + '/welcome/login/');
  });
  app.use('/welcome', express.static(localPath('./public/welcome'), { fallthrough: false }));
  app.use('/fonts', express.static(localPath('./public/fonts'), { fallthrough: false }));
  app.use((req, res, next) => {
    if (['GET', 'HEAD'].includes(req.method) && ['/', '/api/health', '/api/assets/IT-1001/qr'].includes(req.path)) return next();
    res.set('Cache-Control', 'no-store');
    if (sessions.get(token(req)) > Date.now()) return next();
    if (req.method === 'GET' && ['/workspace','/workspace/','/workspace/index.html'].includes(req.path)) return res.redirect(prefix + '/welcome/login/');
    res.sendStatus(401);
  });
}
