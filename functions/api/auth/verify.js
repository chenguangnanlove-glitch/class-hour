import {
  SESSION_TTL_MS,
  clientIp,
  ensureSchema,
  error,
  hashSecret,
  json,
  normalizeEmail,
  originAllowed,
  randomToken,
  rateLimit,
  readJson,
  safeEqual,
  sessionCookie
} from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!originAllowed(request)) return error('请求来源不正确。', 403);
  if (!env.DB) return error('登录服务还没接好数据库，暂时无法登录。', 503);
  await ensureSchema(env.DB);

  const body = await readJson(request);
  const email = normalizeEmail(body && body.email);
  const code = String((body && body.code) || '').replace(/\s/g, '');
  if (!email) return error('请输入正确的邮箱地址。');
  if (!/^\d{6}$/.test(code)) return error('请输入 6 位数字验证码。');

  const hour = 60 * 60 * 1000;
  const ipHour = await rateLimit(env.DB, `verify-ip:${clientIp(request)}`, 20, hour);
  if (!ipHour.ok) return error('尝试次数太多，请稍后再试。', 429);

  const row = await env.DB.prepare(
    'SELECT code_hash, expires_at, attempts FROM otps WHERE email = ?'
  ).bind(email).first();
  if (!row) return error('请先获取验证码。');
  if (row.expires_at < Date.now()) {
    await env.DB.prepare('DELETE FROM otps WHERE email = ?').bind(email).run();
    return error('验证码已过期，请重新获取。');
  }
  if (row.attempts >= 5) {
    await env.DB.prepare('DELETE FROM otps WHERE email = ?').bind(email).run();
    return error('验证码已失效，请重新获取。');
  }

  const codeHash = await hashSecret(env, `otp:${email}`, code);
  if (!safeEqual(codeHash, row.code_hash)) {
    await env.DB.prepare('UPDATE otps SET attempts = attempts + 1 WHERE email = ?').bind(email).run();
    return error('验证码不正确，请再试一次。');
  }

  await env.DB.prepare('DELETE FROM otps WHERE email = ?').bind(email).run();

  const now = Date.now();
  const token = randomToken();
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).bind(await hashSecret(env, 'session', token), email, now, now + SESSION_TTL_MS).run();
  await env.DB.prepare(
    `INSERT INTO users (email, created_at, last_login_at) VALUES (?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET last_login_at = excluded.last_login_at`
  ).bind(email, now, now).run();

  return json({ ok: true, email }, 200, {
    'Set-Cookie': sessionCookie(token, request, SESSION_TTL_MS / 1000)
  });
}
