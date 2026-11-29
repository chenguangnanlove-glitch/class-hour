const COOKIE = 'jks_session';
const OTP_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers
    }
  });
}

function error(message, status = 400) {
  return json({ ok: false, error: message }, status);
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return '';
  return email;
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
}

function originAllowed(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function isSecureRequest(request) {
  const url = new URL(request.url);
  return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}

function isLocalDevHost(request) {
  const host = new URL(request.url).hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

function sessionCookie(token, request, maxAgeSeconds) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(maxAgeSeconds)}`];
  if (isSecureRequest(request)) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie(request) {
  return sessionCookie('deleted', request, 0);
}

function readCookie(request, name = COOKIE) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

function randomDigits(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => (byte % 10).toString()).join('');
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(value) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function hashSecret(env, kind, value) {
  return sha256Hex(`${kind}:${env.AUTH_PEPPER || ''}:${value}`);
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function ensureSchema(db) {
  if (!db) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users (
      email TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      last_login_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS otps (
      email TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS sessions_email ON sessions(email)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      window_start INTEGER NOT NULL
    )`)
  ]);
}

async function rateLimit(db, key, max, windowMs) {
  const now = Date.now();
  const row = await db.prepare('SELECT count, window_start FROM rate_limits WHERE key = ?').bind(key).first();
  if (!row || now - row.window_start >= windowMs) {
    await db.prepare('INSERT OR REPLACE INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)').bind(key, now).run();
    return { ok: true };
  }
  if (row.count >= max) return { ok: false };
  await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
  return { ok: true };
}

async function getSession(env, request) {
  if (!env.DB) return null;
  await ensureSchema(env.DB);
  const token = readCookie(request);
  if (!token) return null;
  const tokenHash = await hashSecret(env, 'session', token);
  const now = Date.now();
  const row = await env.DB.prepare('SELECT email, expires_at FROM sessions WHERE token_hash = ?').bind(tokenHash).first();
  if (!row || row.expires_at < now) {
    if (row) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return { email: row.email };
}

async function sendMail(env, email, code) {
  const key = env.RESEND_API_KEY;
  const from = env.AUTH_FROM_EMAIL;
  if (!key || !from) {
    const failure = new Error('mail_not_configured');
    failure.code = 'mail_not_configured';
    throw failure;
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: '简课时验证码',
      text: `您的简课时登录验证码是 ${code}。验证码 5 分钟内有效，只能用一次。如果不是您本人在操作，请忽略这封邮件。`,
      html: `<p>您的简课时登录验证码是：</p><p style="font-size:28px;letter-spacing:8px;font-weight:700">${code}</p><p>验证码 5 分钟内有效，只能用一次。如果不是您本人在操作，请忽略这封邮件。</p>`
    })
  });
  if (!response.ok) {
    const failure = new Error('mail_failed');
    failure.code = 'mail_failed';
    throw failure;
  }
}

export {
  COOKIE,
  OTP_TTL_MS,
  SESSION_TTL_MS,
  json,
  error,
  normalizeEmail,
  clientIp,
  originAllowed,
  isLocalDevHost,
  sessionCookie,
  clearCookie,
  readCookie,
  randomDigits,
  randomToken,
  safeEqual,
  hashSecret,
  readJson,
  ensureSchema,
  rateLimit,
  getSession,
  sendMail
};
