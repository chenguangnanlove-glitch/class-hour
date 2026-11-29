/* 正式课本的邮箱验证码登录。演示课本不使用。不上传课时账本。 */
(() => {
  'use strict';
  const Auth = { session: null };

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'include',
      ...options,
      headers: { 'content-type': 'application/json', ...(options.headers || {}) }
    });
    let data = {};
    try { data = await response.json(); } catch (_) {}
    if (!response.ok || data.ok === false) {
      throw new Error(data.error || '请求失败，请稍后再试。');
    }
    return data;
  }

  Auth.refresh = async function () {
    try {
      const data = await request('/api/auth/me');
      Auth.session = data.email ? { email: data.email } : null;
    } catch (_) {
      Auth.session = null;
    }
    return Auth.session;
  };

  Auth.sendCode = function (email) {
    return request('/api/auth/send-code', { method: 'POST', body: JSON.stringify({ email }) });
  };

  Auth.login = async function (email, code) {
    const data = await request('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email, code }) });
    Auth.session = { email: data.email };
    return Auth.session;
  };

  Auth.logout = async function () {
    await request('/api/auth/logout', { method: 'POST', body: '{}' });
    Auth.session = null;
  };

  window.Auth = Auth;
})();
