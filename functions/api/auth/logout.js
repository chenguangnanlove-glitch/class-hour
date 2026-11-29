import {
  SESSION_COOKIE,
  clearSessionCookie,
  getSecret,
  json,
  parseCookies,
  sha256Hex,
} from '../../../server/core.js';

export async function onRequestPost({ request, env }) {
  if (env && env.DB) {
    const cookies = parseCookies(request);
    const token = cookies[SESSION_COOKIE];
    if (token) {
      const tokenHash = await sha256Hex(`${token}:${getSecret(env)}`);
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?')
        .bind(tokenHash)
        .run();
    }
  }
  return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie(request) });
}
