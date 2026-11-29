import {
  OTP_TTL_MS,
  clientIp,
  ensureSchema,
  error,
  hashSecret,
  isLocalDevHost,
  json,
  normalizeEmail,
  originAllowed,
  randomDigits,
  rateLimit,
  readJson,
  sendMail
} from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!originAllowed(request)) return error('请求来源不正确。', 403);
  if (!env.DB) return error('登录服务还没接好数据库，暂时无法发送验证码。', 503);
  await ensureSchema(env.DB);

  const body = await readJson(request);
  const email = normalizeEmail(body && body.email);
  if (!email) return error('请输入正确的邮箱地址。');

  const ip = clientIp(request);
  const hour = 60 * 60 * 1000;
  const emailHour = await rateLimit(env.DB, `send-email:${email}`, 5, hour);
  if (!emailHour.ok) return error('这封邮箱请求太频繁，请稍后再试。', 429);
  const ipHour = await rateLimit(env.DB, `send-ip:${ip}`, 10, hour);
  if (!ipHour.ok) return error('请求太频繁，请稍后再试。', 429);
  const cooldown = await rateLimit(env.DB, `send-cool:${email}`, 1, 60 * 1000);
  if (!cooldown.ok) return error('验证码刚刚发过，请稍等一分钟再试。', 429);

  const code = randomDigits(6);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT OR REPLACE INTO otps (email, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)'
  ).bind(email, await hashSecret(env, `otp:${email}`, code), now + OTP_TTL_MS, now).run();

  try {
    await sendMail(env, email, code);
  } catch (failure) {
    await env.DB.prepare('DELETE FROM otps WHERE email = ?').bind(email).run();
    if (failure.code === 'mail_not_configured') {
      return error('登录邮件还没配置好，暂时发不出验证码。', 503);
    }
    return error('验证码邮件没发出去，请稍后再试。', 502);
  }

  if (env.AUTH_DEV_LOG === '1' && isLocalDevHost(request)) {
    console.log(`[auth] local OTP for ${email}: ${code}`);
  }

  return json({ ok: true, expiresInSeconds: Math.floor(OTP_TTL_MS / 1000) });
}
