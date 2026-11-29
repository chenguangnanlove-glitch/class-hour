import {
  clearSessionCookie,
  getAuthSession,
  getRegistrationMode,
  json,
} from '../../../server/core.js';

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) {
    return json({
      ok: true,
      cloudEnabled: false,
      reason: 'DB_NOT_CONFIGURED',
      registrationMode: 'open',
      user: null,
    });
  }

  const registrationMode = await getRegistrationMode(env);
  const auth = await getAuthSession(request, env);

  if (auth.blocked) {
    return json(
      {
        ok: true,
        cloudEnabled: true,
        registrationMode,
        user: null,
        blocked: true,
      },
      200,
      { 'set-cookie': clearSessionCookie(request) }
    );
  }

  let ledgerUpdatedAt = null;
  if (auth.user) {
    const ledger = await env.DB.prepare('SELECT updated_at FROM ledgers WHERE user_id = ?')
      .bind(auth.user.id)
      .first();
    ledgerUpdatedAt = ledger ? ledger.updated_at : null;
  }

  return json({
    ok: true,
    cloudEnabled: true,
    registrationMode,
    user: auth.user
      ? { ...auth.user, ledgerUpdatedAt }
      : null,
  });
}
