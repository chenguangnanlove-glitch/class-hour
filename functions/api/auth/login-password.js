/* 简课时 · 密码登录
 *
 * POST /api/auth/login-password
 * body: { email, password }
 *
 * 只对「已设置密码」的账号有效；仅用验证码注册的老账号没有密码，
 * 会收到明确提示，引导去用验证码登录或请管理员重置。
 */

import {
  buildUserPayload,
  errorJson,
  isValidEmail,
  issueSession,
  json,
  normalizeEmail,
  readJson,
  verifyPassword,
} from '../../../server/core.js';

// 简单的内存节流：同一 IP + 邮箱在 10 分钟内最多失败 10 次。
// Workers 实例可能被回收，这是尽力而为的第一道防线，
// 真正的强度来自 PBKDF2 的开销。
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 10;
const failures = new Map();

function failKey(request, email) {
  const ip =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for') ||
    'unknown';
  return `${ip}|${email}`;
}

function recentFailures(key) {
  const now = Date.now();
  const list = (failures.get(key) || []).filter(t => now - t < FAIL_WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

function recordFailure(key) {
  const list = recentFailures(key);
  list.push(Date.now());
  failures.set(key, list);
  // 防止 Map 无限增长
  if (failures.size > 5000) {
    const cutoff = Date.now() - FAIL_WINDOW_MS;
    for (const [k, v] of failures) {
      if (!v.length || v[v.length - 1] < cutoff) failures.delete(k);
    }
  }
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) {
    return errorJson('云端数据库尚未配置（缺少 DB 绑定）', 503, 'DB_NOT_CONFIGURED');
  }

  const body = await readJson(request);
  if (!body) return errorJson('请求格式有误', 400, 'INVALID_JSON');

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return errorJson('请输入正确的邮箱地址', 400, 'INVALID_EMAIL');
  }
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) {
    return errorJson('请输入密码', 400, 'INVALID_PASSWORD');
  }

  const key = failKey(request, email);
  const recent = recentFailures(key);
  if (recent.length >= FAIL_LIMIT) {
    const retryAfter = Math.max(
      1,
      Math.ceil((FAIL_WINDOW_MS - (Date.now() - recent[0])) / 1000)
    );
    return errorJson(
      `密码错误次数过多，请 ${Math.ceil(retryAfter / 60)} 分钟后再试`,
      429,
      'TOO_MANY_ATTEMPTS',
      { retryAfter }
    );
  }

  const row = await env.DB.prepare(
    'SELECT id, email, status, password_hash, invited_by_code, created_at, last_login_at FROM users WHERE email = ?'
  )
    .bind(email)
    .first();

  // 账号不存在与密码错误返回同样的文案，避免探测邮箱是否注册
  const genericFail = () => {
    recordFailure(key);
    return errorJson('邮箱或密码不正确', 401, 'INVALID_CREDENTIALS');
  };

  if (!row) return genericFail();

  if (row.status === 'blocked') {
    return errorJson('该账号已被管理员拉黑，无法登录', 403, 'ACCOUNT_BLOCKED');
  }

  if (!row.password_hash) {
    return errorJson(
      '这个账号还没有设置密码，请改用「验证码登录」，或联系管理员设置密码',
      400,
      'NO_PASSWORD_SET'
    );
  }

  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) return genericFail();

  // 登录成功，清掉该账号的失败计数
  failures.delete(key);

  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
    .bind(now, row.id)
    .run();
  row.last_login_at = now;

  const session = await issueSession(request, env, row.id);
  const user = await buildUserPayload(env, row);

  return json(
    {
      ok: true,
      isNewUser: false,
      user,
      message: '登录成功',
    },
    200,
    { 'set-cookie': session.setCookie }
  );
}
