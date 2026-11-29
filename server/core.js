/* 简课时 · 云端后端公共工具（零外部依赖，兼容 Cloudflare Pages Functions 与 Node 18+） */

export const SESSION_COOKIE = 'jk_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 3600; // 30 天
export const OTP_TTL_SECONDS = 10 * 60; // 10 分钟
export const OTP_COOLDOWN_SECONDS = 60; // 60 秒发送间隔
export const OTP_MAX_ATTEMPTS = 5;

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function errorJson(message, status = 400, code = 'BAD_REQUEST', extra = {}, extraHeaders = {}) {
  return json({ ok: false, error: message, code, ...extra }, status, extraHeaders);
}

export async function readJson(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

export function normalizeInviteCode(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length === 8) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
  }
  return raw.trim().toUpperCase();
}

export function generateId(prefix = '') {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return prefix ? `${prefix}_${hex}` : hex;
}

export function generateToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function generateOtpCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 1000000).padStart(6, '0');
}

export function generateInviteCode() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
    if (i === 3) out += '-';
  }
  return out;
}

export async function sha256Hex(input) {
  const data = new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export function getSecret(env) {
  return (env && env.SESSION_SECRET) || 'jiankeshi-dev-secret-change-in-production';
}

export function parseAdminEmails(env) {
  const raw = (env && (env.ADMIN_EMAILS || env.ADMIN_EMAIL)) || '';
  return raw
    .split(/[,;\s]+/)
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminEmail(email, env) {
  const admins = parseAdminEmails(env);
  return admins.includes(normalizeEmail(email));
}

export function parseCookies(request) {
  const header = request.headers.get('cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

export function buildSessionCookie(request, token, maxAge = SESSION_TTL_SECONDS) {
  const isHttps = (request.url || '').startsWith('https://');
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearSessionCookie(request) {
  return buildSessionCookie(request, '', 0);
}

export async function getRegistrationMode(env) {
  if (!env || !env.DB) return 'open';
  const row = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?')
    .bind('registration_mode')
    .first();
  if (row && (row.value === 'invite_only' || row.value === 'open')) {
    return row.value;
  }
  return env.DEFAULT_REGISTRATION_MODE === 'invite_only' ? 'invite_only' : 'open';
}

export async function setRegistrationMode(env, mode) {
  const normalized = mode === 'invite_only' ? 'invite_only' : 'open';
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ('registration_mode', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(normalized, now)
    .run();
  return normalized;
}

export async function getAuthSession(request, env) {
  if (!env || !env.DB) return { user: null, session: null, blocked: false };
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE];
  if (!token) return { user: null, session: null, blocked: false };

  const tokenHash = await sha256Hex(`${token}:${getSecret(env)}`);
  const row = await env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.expires_at AS session_expires_at,
       u.id AS user_id,
       u.email AS email,
       u.status AS status,
       u.invited_by_code AS invited_by_code,
       u.created_at AS created_at,
       u.last_login_at AS last_login_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row) return { user: null, session: null, blocked: false };

  const now = new Date().toISOString();
  if (row.session_expires_at <= now) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(row.session_id).run();
    return { user: null, session: null, blocked: false };
  }

  if (row.status === 'blocked') {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id).run();
    return { user: null, session: null, blocked: true };
  }

  return {
    session: { id: row.session_id, expiresAt: row.session_expires_at },
    user: {
      id: row.user_id,
      email: row.email,
      status: row.status,
      isAdmin: isAdminEmail(row.email, env),
      invitedByCode: row.invited_by_code || null,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    },
    blocked: false,
  };
}

export async function requireUser(request, env) {
  if (!env || !env.DB) {
    return { error: errorJson('云端数据库尚未配置（缺少 DB 绑定）', 503, 'DB_NOT_CONFIGURED') };
  }
  const auth = await getAuthSession(request, env);
  if (auth.blocked) {
    return {
      error: errorJson(
        '该账号已被管理员拉黑，无法继续使用云端同步',
        403,
        'ACCOUNT_BLOCKED',
        {},
        { 'set-cookie': clearSessionCookie(request) }
      ),
    };
  }
  if (!auth.user) {
    return {
      error: errorJson(
        '请先登录云端账号',
        401,
        'UNAUTHORIZED',
        {},
        { 'set-cookie': clearSessionCookie(request) }
      ),
    };
  }
  return { user: auth.user, session: auth.session };
}

export async function requireAdmin(request, env) {
  const res = await requireUser(request, env);
  if (res.error) return res;
  if (!res.user.isAdmin) {
    return { error: errorJson('仅管理员可访问此功能', 403, 'FORBIDDEN') };
  }
  return res;
}
