import {
  clearCookie,
  ensureSchema,
  hashSecret,
  json,
  originAllowed,
  readCookie
} from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!originAllowed(request)) {
    return json({ ok: false, error: '请求来源不正确。' }, 403);
  }
  const token = readCookie(request);
  if (token && env.DB) {
    await ensureSchema(env.DB);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?')
      .bind(await hashSecret(env, 'session', token))
      .run();
  }
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(request) });
}
