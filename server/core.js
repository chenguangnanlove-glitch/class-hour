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

/* ===== 密码哈希（PBKDF2-SHA256）=====
 *
 * 存储格式：pbkdf2$<迭代次数>$<盐hex>$<派生密钥hex>
 * 把参数写进字符串，以后调高迭代次数时老密码仍可验证，无需强制重置。
 */

const PBKDF2_ITERATIONS = 100000;
const PBKDF2_SALT_BYTES = 16;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const clean = String(hex || '');
  if (clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

async function pbkdf2(password, salt, iterations) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    256
  );
  return new Uint8Array(bits);
}

/** 校验密码格式，返回错误文案或 null */
export function validatePassword(password) {
  if (typeof password !== 'string' || !password) return '请输入密码';
  if (password.length < PASSWORD_MIN_LENGTH) return `密码至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (password.length > PASSWORD_MAX_LENGTH) return `密码不能超过 ${PASSWORD_MAX_LENGTH} 位`;
  return null;
}

/** 生成存储用的密码哈希 */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const derived = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

/** 常数时间比对，避免时序侧信道 */
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** 验证密码；存储格式异常或为空一律返回 false */
export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 1000000) return false;
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!salt || !expected) return false;
  try {
    const actual = await pbkdf2(password, salt, iterations);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** 生成一个人类可读的临时密码（用于管理员重置） */
export function generateTempPassword() {
  // 去掉易混淆字符：0/O、1/l/I
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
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
       u.last_login_at AS last_login_at,
       u.password_hash AS password_hash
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
      hasPassword: Boolean(row.password_hash),
      invitedByCode: row.invited_by_code || null,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    },
    blocked: false,
  };
}

/** 签发会话并返回可直接用于响应的 set-cookie 头
 *  抽出来供「验证码登录」与「密码登录」共用，避免两处逻辑漂移 */
export async function issueSession(request, env, userId) {
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const rawToken = generateToken();
  const tokenHash = await sha256Hex(`${rawToken}:${getSecret(env)}`);
  const sessionId = generateId('ses');
  const sessionExpiresAt = new Date(nowDate.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();

  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(sessionId, userId, tokenHash, now, sessionExpiresAt, now)
    .run();

  return { setCookie: buildSessionCookie(request, rawToken), now, sessionId };
}

/** 组装登录成功后返回给前端的用户对象 */
export async function buildUserPayload(env, row) {
  const ledger = await env.DB.prepare('SELECT updated_at FROM ledgers WHERE user_id = ?')
    .bind(row.id)
    .first();
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    isAdmin: isAdminEmail(row.email, env),
    hasPassword: Boolean(row.password_hash),
    invitedByCode: row.invited_by_code || null,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at || null,
    ledgerUpdatedAt: ledger ? ledger.updated_at : null,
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
