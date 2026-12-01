/* 简课时 · 云端账号、邮箱验证码登录、账本同步与管理员控制台 */
(() => {
  'use strict';
  const isDemo = document.body.dataset.edition === 'demo';

  const state = {
    initialized: false,
    cloudEnabled: false,
    registrationMode: 'open', // 'open' | 'invite_only'
    user: null,
    syncStatus: 'idle', // 'idle' | 'syncing' | 'synced' | 'error'
    lastSyncAt: null,
    adminLoaded: false,
    adminLoading: false,
    adminUsers: [],
    adminStats: { total: 0, active: 0, blocked: 0 },
    adminInvites: [],
    latestInvite: null,
    userQuery: '',
    userFilter: 'all', // 'all' | 'active' | 'blocked'
    otpCountdown: 0,
    otpTimer: null,
    syncTimer: null,
    suppressNextSync: false,
    forceInviteInput: false,
    authTab: 'otp', // 'otp' | 'password'
  };

  // 管理员生成临时密码后暂存于此，供「复制密码」按钮读取。
  // 不内联进 onclick 的字符串里：密码若含引号会破坏属性，
  // 而且 esc() 只保证 HTML 安全，不保证 JS 字符串字面量安全。
  let pendingTempPassword = null;

  function fmtTime(iso) {
    if (!iso || !Number.isFinite(Date.parse(iso))) return '从未';
    return new Date(iso).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  function hasLocalData(ledger) {
    if (!ledger) return false;
    return (
      (ledger.students && ledger.students.length > 0) ||
      (ledger.records && ledger.records.length > 0) ||
      (ledger.schedules && ledger.schedules.length > 0) ||
      (ledger.occurrences && ledger.occurrences.length > 0)
    );
  }

  // 同步基线：记住上次成功同步时的云端时间戳和本地快照，
  // 用来区分「这台设备改的」和「另一台设备改的」。
  const BASELINE_KEY = 'jiankeshi-cloud-baseline-v1';

  /* 基线必须按账号隔离：本地账本是单库（不区分账号），所以基线是唯一
     能区分「这份数据属于谁」的参照物。换账号时若沿用上一个账号的基线，
     会把「不同账号的数据」误判成「同一账号的本地改动」。 */
  function getBaseline() {
    try {
      const raw = localStorage.getItem(BASELINE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== 'object') return null;
      const currentUserId = state.user && state.user.id ? state.user.id : null;
      // 没有 userId 的老基线、或账号对不上，一律当作「无基线」处理，
      // 退回按内容比对，宁可多弹一次确认也不误判方向。
      if (!parsed.userId || !currentUserId || parsed.userId !== currentUserId) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function setBaseline(cloudUpdatedAt, ledger) {
    const userId = state.user && state.user.id ? state.user.id : null;
    if (!userId) return; // 未登录时不留基线
    try {
      localStorage.setItem(
        BASELINE_KEY,
        JSON.stringify({
          userId,
          cloudUpdatedAt: cloudUpdatedAt || null,
          snapshot: JSON.stringify(ledger || null),
        })
      );
    } catch {
      // 隐私模式或存储已满时忽略，下次退回按内容比对
    }
  }

  function clearBaseline() {
    try {
      localStorage.removeItem(BASELINE_KEY);
    } catch {
      // 忽略：清不掉也不影响正确性，getBaseline 会因 userId 不匹配而失效
    }
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const err = new Error('云端接口未启用');
      err.code = 'NOT_JSON';
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || '请求失败，请稍后重试');
      err.code = data.code || 'HTTP_' + res.status;
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function getInviteFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get('invite') || '').trim().toUpperCase();
    } catch {
      return '';
    }
  }

  function clearInviteFromUrl() {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {}
  }

  function inviteShareUrl(code) {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('invite', code);
    return url.toString();
  }

  async function copyText(text, okMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      toast(okMsg || '已复制');
    } catch {
      toast('复制失败，请手动长按复制', null, null, 'error');
    }
  }

  async function init() {
    if (isDemo) {
      state.initialized = true;
      state.cloudEnabled = false;
      return;
    }
    try {
      const data = await api('/api/auth/status', { method: 'GET' });
      state.initialized = true;
      state.cloudEnabled = Boolean(data.cloudEnabled);
      state.registrationMode = data.registrationMode || 'open';
      state.user = data.user || null;
      state.lastSyncAt = state.user ? state.user.ledgerUpdatedAt : null;

      if (data.blocked) {
        toast('该账号已被管理员拉黑，无法从云端登录和同步（本地账本未受影响）', null, null, 'error');
      }

      render();

      const urlInvite = getInviteFromUrl();
      if (state.cloudEnabled && !state.user && urlInvite) {
        openAuth(urlInvite);
      }

      // 已登录时主动对一次账：否则在另一台设备上做的改动永远看不到
      if (state.cloudEnabled && state.user && !data.blocked) {
        reconcile({ silent: true }).catch(() => {});
      }
    } catch {
      // 纯本地静态运行（例如 python3 -m http.server）时静默降级为本地模式
      state.initialized = true;
      state.cloudEnabled = false;
      state.user = null;
      render();
    }
  }

  function handleSessionRevoked(err) {
    if (err && (err.code === 'ACCOUNT_BLOCKED' || err.code === 'UNAUTHORIZED')) {
      state.user = null;
      state.syncStatus = 'idle';
      state.adminLoaded = false;
      if (typeof page !== 'undefined' && page === 'admin') {
        page = 'me';
      }
      render();
      toast(
        err.code === 'ACCOUNT_BLOCKED'
          ? '你的账号已被拉黑，云端同步已停止（本地账本未受影响）'
          : '云端登录已失效，请重新登录（本地账本未受影响）',
        null,
        null,
        'error'
      );
      return true;
    }
    return false;
  }

  async function uploadLedger(silent = false) {
    if (!state.cloudEnabled || !state.user) return;
    const local = Store.get();
    if (!local) return;
    state.syncStatus = 'syncing';
    if (!silent) render();
    try {
      const res = await api('/api/ledger', {
        method: 'PUT',
        body: JSON.stringify({ ledger: local }),
      });
      state.syncStatus = 'synced';
      state.lastSyncAt = res.updatedAt;
      if (state.user) state.user.ledgerUpdatedAt = res.updatedAt;
      setBaseline(res.updatedAt, local);
      render();
      if (!silent) toast('已同步到云端');
    } catch (err) {
      state.syncStatus = 'error';
      if (!handleSessionRevoked(err)) {
        render();
        if (!silent) toast(err.message || '同步失败，请稍后重试', null, null, 'error');
      }
    }
  }

  function scheduleSync() {
    if (isDemo || !state.cloudEnabled || !state.user) return;
    if (state.suppressNextSync) {
      state.suppressNextSync = false;
      return;
    }
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(() => {
      uploadLedger(true);
    }, 1200);
  }

  async function applyCloudLedger(cloudLedger, updatedAt) {
    Engine.normalize(cloudLedger);
    Store.validate(cloudLedger);
    state.suppressNextSync = true;
    await Store.restore(cloudLedger);
    state.lastSyncAt = updatedAt;
    state.syncStatus = 'synced';
    if (state.user) state.user.ledgerUpdatedAt = updatedAt;
    setBaseline(updatedAt, Store.get());
    render();
    toast('已从云端恢复账本');
  }

  /* 双向同步：先读云端，再判断是上传、拉取还是询问用户。
     silent=true 用于启动时自动同步，出错不打扰用户。 */
  async function reconcile({ silent = true } = {}) {
    if (isDemo || !state.cloudEnabled || !state.user) return { action: 'skip' };

    let remote;
    try {
      remote = await api('/api/ledger', { method: 'GET' });
    } catch (err) {
      if (!handleSessionRevoked(err) && !silent) {
        toast('无法读取云端账本：' + (err.message || '请稍后重试'), null, null, 'error');
      }
      return { action: 'error' };
    }

    const local = Store.get();
    const localSnap = JSON.stringify(local || null);
    const localHas = hasLocalData(local);
    const remoteHas = Boolean(remote.ledger) && hasLocalData(remote.ledger);
    const base = getBaseline();
    const localChanged = base ? localSnap !== base.snapshot : localHas;
    const remoteChanged = base ? remote.updatedAt !== base.cloudUpdatedAt : remoteHas;

    if (!remoteHas && !localHas) {
      setBaseline(remote.updatedAt, local);
      state.syncStatus = 'idle';
      render();
      return { action: 'none' };
    }

    if (!remoteHas && localHas) {
      await uploadLedger(silent);
      return { action: 'upload' };
    }

    if (remoteHas && !localHas) {
      await applyCloudLedger(remote.ledger, remote.updatedAt);
      return { action: 'pull' };
    }

    // 两边都有数据：内容相同则只刷新同步时间
    if (localSnap === JSON.stringify(remote.ledger)) {
      state.lastSyncAt = remote.updatedAt;
      state.syncStatus = 'synced';
      if (state.user) state.user.ledgerUpdatedAt = remote.updatedAt;
      setBaseline(remote.updatedAt, remote.ledger);
      render();
      return { action: 'none' };
    }

    // 只有云端动过 → 拉下来（另一台设备改的）
    if (remoteChanged && !localChanged) {
      await applyCloudLedger(remote.ledger, remote.updatedAt);
      return { action: 'pull' };
    }

    // 只有本机动过 → 推上去
    if (localChanged && !remoteChanged) {
      await uploadLedger(silent);
      return { action: 'upload' };
    }

    // 两边都动过（或首次同步时两边都有数据）→ 让用户选，绝不静默覆盖
    window.__cloudPendingLedger = remote;
    sheet(
      '选择要保留的账本',
      '<div class="pref-sheet">' +
        '<p>这台设备和云端都有账本数据，请选择本次同步方向：</p>' +
        '<p class="cloud-tip">云端最近更新：' + esc(fmtTime(remote.updatedAt)) + '（' + (remote.ledger.students ? remote.ledger.students.length : 0) + ' 名学生）<br>本机当前账本：' + (local.students ? local.students.length : 0) + ' 名学生</p>' +
        '<div class="pref-actions">' +
        '<button type="button" onclick="Cloud.resolveSync(\'cloud\')">使用云端账本</button>' +
        '<button type="button" class="pref-primary" onclick="Cloud.resolveSync(\'local\')">用本机覆盖云端</button>' +
        '</div></div>'
    );
    return { action: 'conflict' };
  }

  async function syncAfterLogin() {
    try {
      const remote = await api('/api/ledger', { method: 'GET' });
      const local = Store.get();
      const localHas = hasLocalData(local);
      const remoteHas = remote.ledger && hasLocalData(remote.ledger);

      if (!remoteHas && localHas) {
        await uploadLedger(true);
        toast('登录成功，已将本地账本同步到云端');
        return;
      }
      if (remoteHas && !localHas) {
        await applyCloudLedger(remote.ledger, remote.updatedAt);
        return;
      }
      if (remoteHas && localHas) {
        if (JSON.stringify(remote.ledger) === JSON.stringify(local)) {
          state.lastSyncAt = remote.updatedAt;
          state.syncStatus = 'synced';
          setBaseline(remote.updatedAt, remote.ledger);
          render();
          toast('登录成功，云端与本地账本一致');
          return;
        }
        window.__cloudPendingLedger = remote;
        sheet(
          '选择要保留的账本',
          '<div class="pref-sheet">' +
            '<p>当前设备和云端都有账本数据，请选择本次同步方向：</p>' +
            '<p class="cloud-tip">云端最近更新：' + esc(fmtTime(remote.updatedAt)) + '（' + (remote.ledger.students ? remote.ledger.students.length : 0) + ' 名学生）<br>本机当前账本：' + local.students.length + ' 名学生</p>' +
            '<div class="pref-actions">' +
            '<button type="button" onclick="Cloud.resolveSync(\'cloud\')">使用云端账本</button>' +
            '<button type="button" class="pref-primary" onclick="Cloud.resolveSync(\'local\')">用本机覆盖云端</button>' +
            '</div></div>'
        );
        return;
      }
      toast('登录成功');
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast('已登录，但同步检查失败：' + (err.message || '请稍后手动同步'), null, null, 'error');
      }
    }
  }

  async function resolveSync(choice) {
    const remote = window.__cloudPendingLedger;
    window.__cloudPendingLedger = null;
    closeSheet();
    if (choice === 'cloud' && remote && remote.ledger) {
      try {
        await applyCloudLedger(remote.ledger, remote.updatedAt);
      } catch (err) {
        toast('云端账本恢复失败：' + (err.message || ''), null, null, 'error');
      }
    } else if (choice === 'local') {
      await uploadLedger(false);
    }
  }

  async function syncNow() {
    if (!state.user) return openAuth();
    state.syncStatus = 'syncing';
    render();
    const result = await reconcile({ silent: false });
    if (result.action === 'none') toast('云端与本机已一致');
  }

  function startOtpCooldown(seconds) {
    clearInterval(state.otpTimer);
    state.otpCountdown = seconds;
    const updateBtn = () => {
      const btn = document.getElementById('cloud-send-otp');
      if (!btn) return;
      if (state.otpCountdown > 0) {
        btn.disabled = true;
        btn.textContent = state.otpCountdown + ' 秒后重发';
      } else {
        btn.disabled = false;
        btn.textContent = '发送验证码';
      }
    };
    updateBtn();
    state.otpTimer = setInterval(() => {
      state.otpCountdown -= 1;
      if (state.otpCountdown <= 0) {
        clearInterval(state.otpTimer);
        state.otpCountdown = 0;
      }
      updateBtn();
    }, 1000);
  }

  // 登录方式：'otp' 邮箱验证码 | 'password' 密码
  function openAuth(prefillInvite = '', mode) {
    if (!state.cloudEnabled) {
      toast('当前为纯本地模式，尚未连接云端服务', null, null, 'error');
      return;
    }
    const tab = mode || (state.authTab === 'password' ? 'password' : 'otp');
    state.authTab = tab;
    const inviteVal = prefillInvite || getInviteFromUrl() || '';
    const needInviteHint = state.registrationMode === 'invite_only' || Boolean(inviteVal) || state.forceInviteInput;

    const tabHtml =
      '<div class="auth-tabs">' +
      '<button type="button" class="auth-tab' + (tab === 'otp' ? ' on' : '') + '" data-auth="otp" onclick="Cloud.openAuth(\'\', \'otp\')">验证码登录</button>' +
      '<button type="button" class="auth-tab' + (tab === 'password' ? ' on' : '') + '" data-auth="password" onclick="Cloud.openAuth(\'\', \'password\')">密码登录</button>' +
      '</div>';

    const inviteBlock =
      '<div id="cloud-invite-wrap"' + (needInviteHint ? '' : ' hidden') + '>' +
      '<label>邀请码' + (state.registrationMode === 'invite_only' ? '（首次注册必填）' : '（选填）') +
      '<input id="cloud-invite" name="invite" type="text" autocomplete="off" placeholder="例如 AB3D-7K9P" value="' + esc(inviteVal) + '"></label>' +
      '</div>';

    let bodyHtml;
    let formHandler;

    if (tab === 'password') {
      formHandler = 'Cloud.submitPassword(event)';
      const tip =
        state.registrationMode === 'invite_only'
          ? '<p class="cloud-tip warn">首次使用请填邀请码并自行设置密码；已注册过的账号直接输入邮箱和密码。</p>'
          : '<p class="cloud-tip">首次使用会自动按你填的密码注册；已注册过的账号直接登录。</p>';
      bodyHtml =
        tip +
        '<label>邮箱地址<input id="cloud-email" name="email" type="email" required autocomplete="username" placeholder="例如 teacher@example.com"></label>' +
        inviteBlock +
        '<label>密码<input id="cloud-password" name="password" type="password" required autocomplete="current-password" minlength="8" placeholder="至少 8 位"></label>' +
        '<button type="submit" id="cloud-submit" class="pref-primary">登录 / 注册</button>' +
        '<p class="cloud-tip">忘记密码请联系管理员重置。也可以切到「验证码登录」试试。</p>';
    } else {
      formHandler = 'Cloud.verifyOtp(event)';
      const tipHtml =
        state.registrationMode === 'invite_only'
          ? '<p class="cloud-tip warn">新用户需填写邀请码才能注册；已注册过的账号直接输入邮箱验证码登录即可。</p>'
          : '<p class="cloud-tip">输入邮箱获取 6 位验证码即可登录或注册，用于在多台设备间同步你的账本。</p>';
      bodyHtml =
        tipHtml +
        '<label>邮箱地址<input id="cloud-email" name="email" type="email" required autocomplete="email" placeholder="例如 teacher@example.com"></label>' +
        inviteBlock +
        '<label>邮箱验证码<div class="otp-row">' +
        '<input id="cloud-otp" name="code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="6 位数字验证码">' +
        '<button type="button" id="cloud-send-otp" class="otp-btn" onclick="Cloud.sendOtp()">' + (state.otpCountdown > 0 ? state.otpCountdown + ' 秒后重发' : '发送验证码') + '</button>' +
        '</div></label>' +
        '<button type="submit" id="cloud-submit" class="pref-primary">登录 / 注册</button>' +
        (state.hasPasswordAccountHint ? '' : '');
    }

    sheet(
      '云端账号登录 / 注册',
      '<form class="pref-sheet" onsubmit="' + formHandler + '">' + tabHtml + bodyHtml + '</form>'
    );
    if (state.otpCountdown > 0) {
      const btn = document.getElementById('cloud-send-otp');
      if (btn) btn.disabled = true;
    }
  }

  /* 密码登录 / 首次注册：先尝试登录，账号不存在则按密码注册 */
  async function submitPassword(event) {
    event.preventDefault();
    const email = (document.getElementById('cloud-email') || {}).value || '';
    const password = (document.getElementById('cloud-password') || {}).value || '';
    const inviteEl = document.getElementById('cloud-invite');
    const inviteCode = inviteEl ? inviteEl.value.trim() : '';

    if (!email.trim()) return toast('请输入邮箱地址', null, null, 'error');
    if (!password) return toast('请输入密码', null, null, 'error');
    if (password.length < 8) return toast('密码至少 8 位', null, null, 'error');

    const btn = document.getElementById('cloud-submit');
    if (btn) { btn.disabled = true; btn.textContent = '处理中…'; }

    const restore = () => {
      if (btn) { btn.disabled = false; btn.textContent = '登录 / 注册'; }
    };

    try {
      let data;
      try {
        // 先按登录处理（已验证过的账号）
        data = await api('/api/auth/login-password', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim(), password }),
        });
      } catch (err) {
        if (err.code === 'NO_PASSWORD_SET') {
          restore();
          toast('这个账号还没设置密码，请用「验证码登录」', null, null, 'error');
          return;
        }
        if (err.code !== 'INVALID_CREDENTIALS') throw err;

        // 登录失败，可能是新账号 → 尝试按密码注册
        try {
          data = await api('/api/auth/register-password', {
            method: 'POST',
            body: JSON.stringify({ email: email.trim(), password, inviteCode }),
          });
        } catch (regErr) {
          restore();
          if (regErr.code === 'ALREADY_REGISTERED') {
            toast('邮箱或密码不正确', null, null, 'error');
          } else if (regErr.code === 'INVITE_REQUIRED' || regErr.code === 'INVALID_INVITE') {
            // 不重渲染弹窗，否则用户刚填的邮箱和密码会被清空。
            // 与 sendOtp 的处理保持一致：只把邀请码输入框露出来并聚焦。
            state.registrationMode = 'invite_only';
            state.forceInviteInput = true;
            const wrap = document.getElementById('cloud-invite-wrap');
            if (wrap) wrap.hidden = false;
            const inviteField = document.getElementById('cloud-invite');
            if (inviteField) inviteField.focus();
            toast(regErr.message || '需要有效邀请码，请填写后重试', null, null, 'error');
          } else {
            toast(regErr.message || '注册失败', null, null, 'error');
          }
          return;
        }
      }

      state.user = data.user || null;
      state.registrationMode = data.registrationMode || state.registrationMode;
      state.syncStatus = 'idle';
      closeSheet();
      clearInviteFromUrl();
      render();
      toast(data.isNewUser ? '注册成功，已自动登录' : '登录成功');
      await reconcile({ silent: false });
    } catch (err) {
      restore();
      if (!handleSessionRevoked(err)) {
        toast(err.message || '操作失败，请稍后重试', null, null, 'error');
      }
    }
  }

  async function sendOtp() {
    const emailEl = document.getElementById('cloud-email');
    const inviteEl = document.getElementById('cloud-invite');
    const btn = document.getElementById('cloud-send-otp');
    const email = (emailEl ? emailEl.value : '').trim();
    const inviteCode = (inviteEl ? inviteEl.value : '').trim();

    if (!email) {
      toast('请先填写邮箱地址', null, null, 'error');
      if (emailEl) emailEl.focus();
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '发送中…';
    }
    try {
      const res = await api('/api/auth/send-code', {
        method: 'POST',
        body: JSON.stringify({ email, inviteCode }),
      });
      startOtpCooldown(res.cooldown || 60);
      toast(res.message || '验证码已发送，请查收邮箱');
      const otpEl = document.getElementById('cloud-otp');
      if (otpEl) otpEl.focus();
    } catch (err) {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '发送验证码';
      }
      if (err.code === 'INVITE_REQUIRED') {
        state.registrationMode = 'invite_only';
        state.forceInviteInput = true;
        const wrap = document.getElementById('cloud-invite-wrap');
        if (wrap) wrap.hidden = false;
        if (inviteEl) inviteEl.focus();
      } else if (err.code === 'RATE_LIMITED' && err.data && err.data.retryAfter) {
        startOtpCooldown(err.data.retryAfter);
      }
      toast(err.message || '验证码发送失败', null, null, 'error');
    }
  }

  async function verifyOtp(event) {
    event.preventDefault();
    const emailEl = document.getElementById('cloud-email');
    const inviteEl = document.getElementById('cloud-invite');
    const otpEl = document.getElementById('cloud-otp');
    const submitBtn = document.getElementById('cloud-submit');

    const email = (emailEl ? emailEl.value : '').trim();
    const inviteCode = (inviteEl ? inviteEl.value : '').trim();
    const code = (otpEl ? otpEl.value : '').trim();

    if (!email || !code) return;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '验证中…';
    }

    try {
      const res = await api('/api/auth/verify-code', {
        method: 'POST',
        body: JSON.stringify({ email, code, inviteCode }),
      });
      state.user = res.user;
      state.registrationMode = res.registrationMode || state.registrationMode;
      state.lastSyncAt = res.user ? res.user.ledgerUpdatedAt : null;
      state.adminLoaded = false;
      clearInviteFromUrl();
      closeSheet();
      render();
      await syncAfterLogin();
    } catch (err) {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '登录 / 注册';
      }
      if (err.code === 'INVITE_REQUIRED') {
        const wrap = document.getElementById('cloud-invite-wrap');
        if (wrap) wrap.hidden = false;
        if (inviteEl) inviteEl.focus();
      }
      toast(err.message || '验证失败，请重试', null, null, 'error');
    }
  }

  function confirmLogout() {
    sheet(
      '退出云端登录？',
      '<div class="pref-sheet">' +
        '<p>退出后只是停止云端同步，不会清除你本机浏览器里已经保存的账本。</p>' +
        '<div class="pref-actions">' +
        '<button type="button" onclick="closeSheet()">取消</button>' +
        '<button type="button" class="pref-primary" onclick="Cloud.logout()">确认退出</button>' +
        '</div></div>'
    );
  }

  async function logout() {
    closeSheet();
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch {}
    state.user = null;
    state.syncStatus = 'idle';
    state.adminLoaded = false;
    // 清掉上一个账号的同步基线与内存里拉到的名单，
    // 避免同浏览器切换账号时残留数据被误用
    clearBaseline();
    state.adminUsers = [];
    state.adminInvites = [];
    state.adminStats = { total: 0, active: 0, blocked: 0 };
    state.latestInvite = null;
    state.lastSyncAt = null;
    pendingTempPassword = null;
    if (typeof page !== 'undefined' && page === 'admin') {
      page = 'me';
    }
    render();
    toast('已退出云端登录');
  }

  /* ==================== 管理员控制台 ==================== */

  async function loadAdmin(force = false) {
    if (!state.user || !state.user.isAdmin) return;
    if (state.adminLoading && !force) return;
    state.adminLoading = true;
    render();
    try {
      const [usersRes, invitesRes, settingsRes] = await Promise.all([
        api('/api/admin/users', { method: 'GET' }),
        api('/api/admin/invites', { method: 'GET' }),
        api('/api/admin/settings', { method: 'GET' }),
      ]);
      state.adminUsers = usersRes.users || [];
      state.adminStats = usersRes.stats || { total: state.adminUsers.length, active: 0, blocked: 0 };
      state.adminInvites = invitesRes.invites || [];
      state.registrationMode = settingsRes.registrationMode || state.registrationMode;
      state.adminLoaded = true;
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast(err.message || '加载管理数据失败', null, null, 'error');
      }
    } finally {
      state.adminLoading = false;
      render();
    }
  }

  async function toggleRegistrationMode() {
    const nextMode = state.registrationMode === 'invite_only' ? 'open' : 'invite_only';
    try {
      const res = await api('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ registrationMode: nextMode }),
      });
      state.registrationMode = res.registrationMode;
      render();
      toast(
        state.registrationMode === 'invite_only'
          ? '已关闭公开注册，改为「仅邀请码可注册」'
          : '已恢复公开注册'
      );
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast(err.message || '修改注册开关失败', null, null, 'error');
      }
    }
  }

  async function createInvite() {
    const noteEl = document.getElementById('admin-invite-note');
    const note = noteEl ? noteEl.value.trim() : '';
    try {
      const res = await api('/api/admin/invites', {
        method: 'POST',
        body: JSON.stringify({ note }),
      });
      state.latestInvite = res.invite;
      state.adminInvites = [res.invite, ...state.adminInvites];
      if (noteEl) noteEl.value = '';
      render();
      toast('邀请码已生成：' + res.invite.code);
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast(err.message || '生成邀请码失败', null, null, 'error');
      }
    }
  }

  async function revokeInvite(code) {
    try {
      await api('/api/admin/invites/' + encodeURIComponent(code), { method: 'DELETE' });
      state.adminInvites = state.adminInvites.map(item =>
        item.code === code ? { ...item, status: 'revoked' } : item
      );
      if (state.latestInvite && state.latestInvite.code === code) {
        state.latestInvite = null;
      }
      render();
      toast('邀请码已作废');
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast(err.message || '作废邀请码失败', null, null, 'error');
      }
    }
  }

  function openUserSheet(userId) {
    const u = state.adminUsers.find(item => item.id === userId);
    if (!u) return;
    const isBlocked = u.status === 'blocked';
    // 重置密码对所有账号可用（管理员自己忘了密码也能救）
    const resetBtn =
      '<div class="pref-actions">' +
      '<button type="button" onclick="Cloud.confirmResetPassword(\'' + esc(u.id) + '\')">' +
      (u.hasPassword ? '重置密码' : '设置密码') +
      '</button></div>';

    const actionsHtml = u.isSelf || u.isAdmin
      ? resetBtn + '<p class="cloud-tip">管理员账号受保护，不能在此处拉黑或删除。</p>'
      : resetBtn +
        '<div class="pref-actions">' +
        '<button type="button" class="' + (isBlocked ? '' : 'cloud-btn-warn') + '" onclick="Cloud.confirmBlock(\'' + esc(u.id) + '\',' + (!isBlocked) + ')">' + (isBlocked ? '解除拉黑' : '拉黑账号') + '</button>' +
        '<button type="button" class="cloud-btn-danger" onclick="Cloud.confirmDelete(\'' + esc(u.id) + '\')">删除账号</button>' +
        '</div>' +
        '<p class="cloud-tip">拉黑后对方无法再登录或同步；删除账号会移除该用户的云端账号与云端同步数据，但不会自动清除你或对方电脑里已经下载/保存过的本地账本。</p>';

    sheet(
      '用户详情',
      '<div class="pref-sheet">' +
        '<div class="user-detail-grid">' +
        '<div class="user-detail-row"><span>邮箱</span><b>' + esc(u.email) + '</b></div>' +
        '<div class="user-detail-row"><span>状态</span><b>' + (isBlocked ? '已拉黑（禁止登录）' : '正常') + (u.isAdmin ? ' · 管理员' : '') + '</b></div>' +
        '<div class="user-detail-row"><span>注册时间</span><b>' + esc(fmtTime(u.createdAt)) + '</b></div>' +
        '<div class="user-detail-row"><span>最近登录</span><b>' + esc(fmtTime(u.lastLoginAt)) + '</b></div>' +
        '<div class="user-detail-row"><span>使用邀请码</span><b>' + esc(u.invitedByCode || '无') + '</b></div>' +
        '<div class="user-detail-row"><span>登录方式</span><b>' + (u.hasPassword ? '密码 + 验证码' : '仅验证码') + '</b></div>' +
        '<div class="user-detail-row"><span>云端账本同步</span><b>' + esc(fmtTime(u.ledgerUpdatedAt)) + '</b></div>' +
        '</div>' +
        actionsHtml +
        '</div>'
    );
  }

  async function copyTempPassword() {
    if (!pendingTempPassword) {
      toast('临时密码已失效，请重新生成', null, null, 'error');
      return;
    }
    await copyText(pendingTempPassword, '已复制临时密码');
  }

  function closeTempPassword() {
    pendingTempPassword = null;
    closeSheet();
  }

  /* 用户自助修改 / 设置密码。
     已设过密码的账号必须输入当前密码；从未设过密码的账号（早期验证码注册）
     直接设初始密码即可，当前会话本身就是身份证明。 */
  function openChangePassword() {
    if (!state.user) return openAuth();
    const hasPassword = Boolean(state.user.hasPassword);

    const currentField = hasPassword
      ? '<label>当前密码<input id="cp-current" type="password" required autocomplete="current-password" placeholder="输入现在使用的密码"></label>'
      : '';

    const tip = hasPassword
      ? '<p class="cloud-tip">修改成功后，其他设备上的登录会被退出，这台设备保持登录。</p>'
      : '<p class="cloud-tip">你的账号是早期用验证码注册的，还没有密码。设置后可以用「邮箱 + 密码」登录。</p>';

    sheet(
      hasPassword ? '修改密码' : '设置密码',
      '<form class="pref-sheet" onsubmit="Cloud.submitChangePassword(event)">' +
        tip +
        currentField +
        '<label>新密码<input id="cp-new" type="password" required autocomplete="new-password" minlength="8" placeholder="至少 8 位"></label>' +
        '<label>确认新密码<input id="cp-confirm" type="password" required autocomplete="new-password" minlength="8" placeholder="再输入一次"></label>' +
        '<button type="submit" id="cp-submit" class="pref-primary">' + (hasPassword ? '确认修改' : '设置密码') + '</button>' +
        '</form>'
    );
  }

  async function submitChangePassword(event) {
    event.preventDefault();
    const hasPassword = Boolean(state.user && state.user.hasPassword);
    const currentEl = document.getElementById('cp-current');
    const newEl = document.getElementById('cp-new');
    const confirmEl = document.getElementById('cp-confirm');

    const currentPassword = currentEl ? currentEl.value : '';
    const newPassword = newEl ? newEl.value : '';
    const confirmPassword = confirmEl ? confirmEl.value : '';

    if (hasPassword && !currentPassword) {
      return toast('请输入当前密码', null, null, 'error');
    }
    if (!newPassword) return toast('请输入新密码', null, null, 'error');
    if (newPassword.length < 8) return toast('密码至少 8 位', null, null, 'error');
    if (newPassword !== confirmPassword) return toast('两次输入的新密码不一致', null, null, 'error');
    if (hasPassword && newPassword === currentPassword) {
      return toast('新密码和当前密码相同', null, null, 'error');
    }

    const btn = document.getElementById('cp-submit');
    if (btn) { btn.disabled = true; btn.textContent = '处理中…'; }

    try {
      const res = await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(
          hasPassword ? { currentPassword, newPassword } : { newPassword }
        ),
      });
      if (state.user) state.user.hasPassword = true;
      closeSheet();
      render();
      toast(res.message || '密码已更新');
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = hasPassword ? '确认修改' : '设置密码'; }
      if (err.code === 'INVALID_CREDENTIALS') {
        toast('当前密码不正确', null, null, 'error');
      } else if (!handleSessionRevoked(err)) {
        toast(err.message || '操作失败，请稍后重试', null, null, 'error');
      }
    }
  }

  function confirmResetPassword(userId) {
    const u = state.adminUsers.find(item => item.id === userId);
    if (!u) return;
    sheet(
      '重置密码',
      '<div class="pref-sheet">' +
        '<p><b>' + esc(u.email) + '</b></p>' +
        '<p>系统会生成一个临时密码，请把它转告给对方。设置后该账号在所有设备上会被登出，需要重新输入新密码登录。</p>' +
        '<p class="cloud-tip">对方的云端账本不会受影响。</p>' +
        '<div class="pref-actions">' +
        '<button type="button" onclick="Cloud.openUserSheet(\'' + esc(u.id) + '\')">返回</button>' +
        '<button type="button" class="pref-primary" onclick="Cloud.execResetPassword(\'' + esc(u.id) + '\')">生成临时密码</button>' +
        '</div></div>'
    );
  }

  async function execResetPassword(userId) {
    try {
      const res = await api('/api/admin/users/' + encodeURIComponent(userId), {
        method: 'PATCH',
        body: JSON.stringify({ action: 'reset-password' }),
      });
      const temp = res.tempPassword || '';
      pendingTempPassword = temp || null;
      sheet(
        '临时密码已生成',
        '<div class="pref-sheet">' +
          '<p>请把这串密码转告给 <b>' + esc(res.email || '') + '</b>：</p>' +
          '<div class="invite-highlight"><div class="invite-code-big">' + esc(temp) + '</div></div>' +
          '<p class="cloud-tip">对方用它登录后，建议在「我的 → 修改密码」里自行改掉。这串密码只显示这一次，关掉后就看不到了。</p>' +
          '<div class="pref-actions">' +
          '<button type="button" onclick="Cloud.copyTempPassword()">复制密码</button>' +
          '<button type="button" class="pref-primary" onclick="Cloud.closeTempPassword()">知道了</button>' +
          '</div></div>'
      );
      loadAdmin(false);
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast(err.message || '重置失败，请稍后重试', null, null, 'error');
      }
    }
  }

  function confirmBlock(userId, shouldBlock) {
    const u = state.adminUsers.find(item => item.id === userId);
    if (!u) return;
    sheet(
      shouldBlock ? '确认拉黑该用户？' : '确认解除拉黑？',
      '<div class="pref-sheet">' +
        '<p><b>' + esc(u.email) + '</b></p>' +
        '<p>' + (shouldBlock ? '拉黑后，该账号会立即退出云端，且不能再通过邮箱验证码登录或同步。' : '解除拉黑后，该邮箱将可以重新登录和同步。') + '</p>' +
        '<div class="pref-actions">' +
        '<button type="button" onclick="Cloud.openUserSheet(\'' + esc(u.id) + '\')">返回</button>' +
        '<button type="button" class="' + (shouldBlock ? 'cloud-btn-warn' : 'pref-primary') + '" onclick="Cloud.execBlock(\'' + esc(u.id) + '\',' + shouldBlock + ')">' + (shouldBlock ? '确认拉黑' : '确认解除') + '</button>' +
        '</div></div>'
    );
  }

  async function execBlock(userId, shouldBlock) {
    try {
      const res = await api('/api/admin/users/' + encodeURIComponent(userId), {
        method: 'PATCH',
        body: JSON.stringify({ action: shouldBlock ? 'block' : 'unblock' }),
      });
      state.adminUsers = state.adminUsers.map(u =>
        u.id === userId ? { ...u, status: res.status, blockedAt: res.blockedAt } : u
      );
      state.adminStats = {
        total: state.adminUsers.length,
        active: state.adminUsers.filter(u => u.status === 'active').length,
        blocked: state.adminUsers.filter(u => u.status === 'blocked').length,
      };
      closeSheet();
      render();
      toast(shouldBlock ? '已拉黑该账号，不能再登录' : '已解除拉黑');
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast(err.message || '操作失败', null, null, 'error');
      }
    }
  }

  function confirmDelete(userId) {
    const u = state.adminUsers.find(item => item.id === userId);
    if (!u) return;
    sheet(
      '确认删除该账号？',
      '<div class="pref-sheet">' +
        '<p><b>' + esc(u.email) + '</b></p>' +
        '<p>删除后，该用户会立即退出云端，不能再从云端登录和同步。此操作不会自动清掉你自己电脑里已经下载或保存过的账本。</p>' +
        '<div class="pref-actions">' +
        '<button type="button" onclick="Cloud.openUserSheet(\'' + esc(u.id) + '\')">返回</button>' +
        '<button type="button" class="cloud-btn-danger" onclick="Cloud.execDelete(\'' + esc(u.id) + '\')">确认删除</button>' +
        '</div></div>'
    );
  }

  async function execDelete(userId) {
    try {
      await api('/api/admin/users/' + encodeURIComponent(userId), { method: 'DELETE' });
      state.adminUsers = state.adminUsers.filter(u => u.id !== userId);
      state.adminStats = {
        total: state.adminUsers.length,
        active: state.adminUsers.filter(u => u.status === 'active').length,
        blocked: state.adminUsers.filter(u => u.status === 'blocked').length,
      };
      closeSheet();
      render();
      toast('账号已删除，已停止其云端登录与同步');
    } catch (err) {
      if (!handleSessionRevoked(err)) {
        toast(err.message || '删除账号失败', null, null, 'error');
      }
    }
  }

  function setUserQuery(val) {
    state.userQuery = val;
    const container = document.getElementById('admin-user-list');
    if (container) container.innerHTML = adminUsersListHtml();
  }

  function setUserFilter(val) {
    state.userFilter = val;
    render();
  }

  function adminUsersListHtml() {
    const q = state.userQuery.trim().toLowerCase();
    const list = state.adminUsers.filter(u => {
      if (state.userFilter !== 'all' && u.status !== state.userFilter) return false;
      if (q && !u.email.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      return '<div class="admin-row"><div class="admin-row-main"><div class="admin-row-meta">' + (state.adminLoading ? '正在加载用户名单…' : '没有符合条件的账号') + '</div></div></div>';
    }

    return list
      .map(u => {
        const badges = [];
        if (u.isAdmin) badges.push('<span class="cloud-badge ok">管理员</span>');
        if (u.isSelf) badges.push('<span class="cloud-badge">当前账号</span>');
        if (u.status === 'blocked') badges.push('<span class="cloud-badge danger">已拉黑</span>');
        return (
          '<button type="button" class="admin-row" onclick="Cloud.openUserSheet(\'' + esc(u.id) + '\')">' +
          '<div class="admin-row-main">' +
          '<div class="admin-row-title"><b>' + esc(u.email) + '</b>' + badges.join('') + '</div>' +
          '<div class="admin-row-meta">' +
          '<span>注册：' + esc(fmtTime(u.createdAt)) + '</span>' +
          '<span>最近登录：' + esc(fmtTime(u.lastLoginAt)) + '</span>' +
          (u.invitedByCode ? '<span>邀请码：' + esc(u.invitedByCode) + '</span>' : '') +
          '</div>' +
          '</div>' +
          '<span class="pref-chevron">' + icon('arrow') + '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  function adminInvitesListHtml() {
    if (!state.adminInvites.length) {
      return '<div class="admin-row"><div class="admin-row-main"><div class="admin-row-meta">还没有生成过邀请码，点上方「生成邀请码」即可创建。</div></div></div>';
    }
    return state.adminInvites
      .map(item => {
        const statusBadge =
          item.status === 'unused'
            ? '<span class="cloud-badge ok">未使用</span>'
            : item.status === 'used'
            ? '<span class="cloud-badge">已使用</span>'
            : '<span class="cloud-badge danger">已作废</span>';
        const metaParts = ['创建：' + fmtTime(item.createdAt)];
        if (item.note) metaParts.push('备注：' + item.note);
        if (item.usedByEmail) metaParts.push('使用人：' + item.usedByEmail + '（' + fmtTime(item.usedAt) + '）');

        const btns =
          item.status === 'unused'
            ? '<div class="admin-row-btns">' +
              '<button type="button" class="admin-mini-btn" onclick="Cloud.copyCode(\'' + esc(item.code) + '\')">复制码</button>' +
              '<button type="button" class="admin-mini-btn" onclick="Cloud.copyLink(\'' + esc(item.code) + '\')">复制链接</button>' +
              '<button type="button" class="admin-mini-btn danger" onclick="Cloud.revokeInvite(\'' + esc(item.code) + '\')">作废</button>' +
              '</div>'
            : '';

        return (
          '<div class="admin-row">' +
          '<div class="admin-row-main">' +
          '<div class="admin-row-title"><span class="admin-row-code">' + esc(item.code) + '</span>' + statusBadge + '</div>' +
          '<div class="admin-row-meta">' + metaParts.map(m => '<span>' + esc(m) + '</span>').join('') + '</div>' +
          '</div>' +
          btns +
          '</div>'
        );
      })
      .join('');
  }

  function adminPageHtml() {
    if (!state.user || !state.user.isAdmin) {
      return (
        '<div class="subhead"><button type="button" class="text-btn" onclick="goBack()">' + icon('chevron-left') + '返回</button><h1>管理</h1></div>' +
        '<div class="empty"><span class="empty-mark">' + icon('shield') + '</span><b>仅管理员可访问</b><p>请使用环境变量 ADMIN_EMAILS 中配置的管理员邮箱登录。</p></div>'
      );
    }

    if (!state.adminLoaded && !state.adminLoading) {
      setTimeout(() => loadAdmin(false), 0);
    }

    const inviteOnly = state.registrationMode === 'invite_only';
    const latestHtml = state.latestInvite
      ? '<div class="invite-highlight">' +
        '<div><small>新生成的邀请码' + (state.latestInvite.note ? ' · ' + esc(state.latestInvite.note) : '') + '</small><div class="invite-code-big">' + esc(state.latestInvite.code) + '</div></div>' +
        '<div class="invite-actions">' +
        '<button type="button" onclick="Cloud.copyCode(\'' + esc(state.latestInvite.code) + '\')">' + icon('copy') + '复制邀请码</button>' +
        '<button type="button" onclick="Cloud.copyLink(\'' + esc(state.latestInvite.code) + '\')">' + icon('link') + '复制邀请链接</button>' +
        '</div></div>'
      : '';

    return (
      '<div class="subhead">' +
      '<div class="titleline">' +
      '<button type="button" class="text-btn" onclick="goBack()">' + icon('chevron-left') + '返回</button>' +
      '<button type="button" class="outline" onclick="Cloud.loadAdmin(true)">' + icon('refresh') + (state.adminLoading ? '刷新中…' : '刷新') + '</button>' +
      '</div>' +
      '<h1>账号与邀请码管理</h1>' +
      '</div>' +
      '<div class="admin-wrap">' +
      // 4. 关闭公开注册开关
      '<section class="pref-panel">' +
      '<div class="pref-heading"><h2>注册开关</h2></div>' +
      '<button type="button" class="pref-row" onclick="Cloud.toggleRegistrationMode()">' +
      '<span class="pref-icon">' + icon('shield') + '</span>' +
      '<span class="pref-copy"><b>仅邀请码可注册</b><small>' +
      (inviteOnly
        ? '已开启：没有邀请码的新用户不能自己注册，已有账号登录不受影响'
        : '已关闭（当前允许公开注册）：点击开启后，新用户必须凭邀请码注册') +
      '</small></span>' +
      '<span aria-hidden="true" class="pref-switch ' + (inviteOnly ? 'on' : '') + '"><i></i></span>' +
      '</button>' +
      '</section>' +
      // 2. 生成和分享邀请码
      '<section class="pref-panel">' +
      '<div class="pref-heading"><h2>邀请码</h2><span>' + state.adminInvites.filter(i => i.status === 'unused').length + ' 个可用</span></div>' +
      '<div class="admin-gen">' +
      '<input id="admin-invite-note" type="text" maxlength="60" placeholder="备注（选填，例如：给张老师）">' +
      '<button type="button" class="gen-btn" onclick="Cloud.createInvite()">' + icon('plus') + '生成邀请码</button>' +
      '</div>' +
      latestHtml +
      '<div class="admin-list">' + adminInvitesListHtml() + '</div>' +
      '</section>' +
      // 1 & 3. 查看登录和注册名单 + 拉黑/删除
      '<div class="admin-stats">' +
      '<div class="admin-stat"><small>已注册邮箱</small><strong>' + state.adminStats.total + '</strong></div>' +
      '<div class="admin-stat"><small>正常使用</small><strong>' + state.adminStats.active + '</strong></div>' +
      '<div class="admin-stat"><small>已拉黑</small><strong>' + state.adminStats.blocked + '</strong></div>' +
      '</div>' +
      '<section class="pref-panel">' +
      '<div class="pref-heading"><h2>注册与登录名单</h2><span>点选用户可拉黑或删除</span></div>' +
      '<div class="admin-filter-bar">' +
      '<label class="search">' + icon('search') + '<input type="search" placeholder="搜索邮箱" value="' + esc(state.userQuery) + '" oninput="Cloud.setUserQuery(this.value)"></label>' +
      '<div class="chips">' +
      '<button type="button" aria-pressed="' + (state.userFilter === 'all') + '" onclick="Cloud.setUserFilter(\'all\')">全部</button>' +
      '<button type="button" aria-pressed="' + (state.userFilter === 'active') + '" onclick="Cloud.setUserFilter(\'active\')">正常</button>' +
      '<button type="button" aria-pressed="' + (state.userFilter === 'blocked') + '" onclick="Cloud.setUserFilter(\'blocked\')">已拉黑</button>' +
      '</div>' +
      '</div>' +
      '<div class="admin-list" id="admin-user-list">' + adminUsersListHtml() + '</div>' +
      '</section>' +
      '</div>'
    );
  }

  function settingsSectionHtml(rowFn) {
    if (isDemo) return '';
    if (!state.initialized) {
      return '<section class="pref-panel"><div class="pref-heading"><h2>云端与账号</h2></div>' +
        rowFn('cloud', '正在检查云端状态…', '本地账本可随时正常使用', 'Cloud.init()') +
        '</section>';
    }
    if (!state.cloudEnabled) {
      return '<section class="pref-panel"><div class="pref-heading"><h2>云端与账号</h2></div>' +
        rowFn('cloud', '当前为本地离线模式', '部署到 Cloudflare Pages 并绑定 D1 后可开启登录与管理', 'Cloud.init()') +
        '</section>';
    }
    if (!state.user) {
      const caption =
        state.registrationMode === 'invite_only'
          ? '当前仅邀请码可注册 · 已有账号可直接登录'
          : '邮箱验证码登录，支持多设备云端同步';
      return '<section class="pref-panel"><div class="pref-heading"><h2>云端与账号</h2></div>' +
        rowFn('cloud', '登录 / 注册云端账号', caption, 'Cloud.openAuth()') +
        '</section>';
    }

    const syncLabel =
      state.syncStatus === 'syncing'
        ? '正在同步…'
        : state.lastSyncAt
        ? '最近同步：' + fmtTime(state.lastSyncAt)
        : '点击立即将本机账本同步到云端';

    return (
      '<section class="pref-panel"><div class="pref-heading"><h2>云端与账号</h2></div>' +
      rowFn('cloud', esc(state.user.email), syncLabel, 'Cloud.syncNow()', '<span class="cloud-badge ok">立即同步</span>') +
      (state.user.isAdmin
        ? rowFn('shield', '管理页（用户与邀请码）', '查看注册登录名单、生成邀请码、拉黑删除与注册开关', 'openAdmin()')
        : '') +
      rowFn(
        'shield',
        state.user.hasPassword ? '修改密码' : '设置密码',
        state.user.hasPassword ? '需要先输入当前密码' : '当前账号还没有密码',
        'Cloud.openChangePassword()'
      ) +
      rowFn('logout', '退出云端登录', '只退出云端同步，不会清除本机账本', 'Cloud.confirmLogout()') +
      '</section>'
    );
  }

  window.addEventListener('localledgerwrite', scheduleSync);

  window.Cloud = {
    init,
    openAuth,
    sendOtp,
    verifyOtp,
    submitPassword,
    confirmLogout,
    logout,
    syncNow,
    resolveSync,
    loadAdmin,
    toggleRegistrationMode,
    createInvite,
    revokeInvite,
    openUserSheet,
    openChangePassword,
    submitChangePassword,
    confirmResetPassword,
    execResetPassword,
    copyTempPassword,
    closeTempPassword,
    confirmBlock,
    execBlock,
    confirmDelete,
    execDelete,
    setUserQuery,
    setUserFilter,
    copyCode: code => copyText(code, '已复制邀请码：' + code),
    copyLink: code => copyText(inviteShareUrl(code), '已复制邀请链接，发给对方即可打开注册'),
    settingsSectionHtml,
    adminPageHtml,
    getState: () => state,
  };
})();
