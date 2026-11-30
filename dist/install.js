/* 简课时 · 安装到桌面引导
 *
 * 三种情况分别处理：
 *   1. 浏览器支持 beforeinstallprompt（Chrome / Edge / 安卓 Chrome）→ 一键安装
 *   2. iOS Safari / 微信内置 → 图文说明「分享 → 添加到主屏幕」
 *   3. 已经装过了 → 显示已安装，不重复引导
 */
(() => {
  'use strict';

  let deferredPrompt = null;      // 捕获到可用的安装事件
  let installedNow = false;       // 本次会话内刚装好

  // ---- 环境判断 ----

  function isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      window.navigator.standalone === true
    );
  }

  function ua() {
    return (navigator.userAgent || '').toLowerCase();
  }

  function platform() {
    const u = ua();
    // 微信 / QQ / 钉钉 / 企业微信 等内置浏览器
    if (/micromessenger|qq\/|dingtalk|wxwork|alipayclient|weibo/.test(u)) return 'inapp';
    if (/iphone|ipad|ipod/.test(u)) return 'ios';
    // iPadOS 13+ 伪装成 Mac，用触摸点判断
    if (/macintosh/.test(u) && navigator.maxTouchPoints > 1) return 'ios';
    if (/android/.test(u)) return 'android';
    return 'desktop';
  }

  function isIOS() {
    return /iphone|ipad|ipod/.test(ua()) || (/macintosh/.test(ua()) && navigator.maxTouchPoints > 1);
  }

  function isSafari() {
    const u = ua();
    return /safari/.test(u) && !/chrome|chromium|crios|fxios|edgios/.test(u);
  }

  function browserName() {
    const u = ua();
    if (/edg\//.test(u)) return 'Edge';
    if (/chrome|crios/.test(u)) return 'Chrome';
    if (/firefox|fxios/.test(u)) return 'Firefox';
    if (/safari/.test(u)) return 'Safari';
    return '浏览器';
  }

  // ---- 事件捕获 ----

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredPrompt = event;
    // 设置页的入口文案随之更新
    if (typeof window.render === 'function') {
      try { window.render(); } catch { /* 渲染失败不影响安装能力 */ }
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedNow = true;
    if (typeof window.toast === 'function') {
      window.toast('已安装到桌面，以后从桌面图标打开即可');
    }
    if (typeof window.closeSheet === 'function') window.closeSheet();
    if (typeof window.render === 'function') {
      try { window.render(); } catch { /* 同上 */ }
    }
  });

  // ---- 状态 ----

  /** 是否已经装好（本次或之前） */
  function isInstalled() {
    return installedNow || isStandalone();
  }

  /** 能否一键安装（有捕获到 prompt） */
  function canPrompt() {
    return Boolean(deferredPrompt);
  }

  /** 设置页那一行该显示什么 */
  function statusText() {
    if (isInstalled()) return '已安装，从桌面图标打开';
    if (canPrompt()) return '点一下即可安装';
    const p = platform();
    if (p === 'ios') return '需要几步手动添加';
    if (p === 'inapp') return '需先切换到系统浏览器';
    if (p === 'android') return '用 Chrome 菜单安装';
    return '用地址栏旁的安装按钮';
  }

  // ---- 弹窗内容 ----

  function stepsHtml(items) {
    return (
      '<ol class="install-steps">' +
      items.map(t => '<li>' + t + '</li>').join('') +
      '</ol>'
    );
  }

  // iOS 分享按钮的示意图（用 SVG 画，不依赖图片资源）
  const shareIcon =
    '<svg class="install-inline-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 15V3"/><path d="m8 7 4-4 4 4"/><path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>' +
    '</svg>';

  const addIcon =
    '<svg class="install-inline-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M12 9v6"/><path d="M9 12h6"/>' +
    '</svg>';

  const menuIcon =
    '<svg class="install-inline-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>' +
    '</svg>';

  function bodyHtml() {
    if (isInstalled()) {
      return (
        '<div class="pref-sheet">' +
        '<p class="cloud-tip">已经装好了。请从手机桌面的「简课时」图标打开，不要再用浏览器里的网址，' +
        '两者数据不互通。</p>' +
        '<p>如果桌面图标不见了，重新走一遍添加流程即可，云端账本会重新同步下来。</p>' +
        '<div class="pref-actions"><button type="button" class="pref-primary" onclick="closeSheet()">知道了</button></div>' +
        '</div>'
      );
    }

    const p = platform();

    if (p === 'inapp') {
      return (
        '<div class="pref-sheet">' +
        '<p class="cloud-tip warn">你现在在微信 / QQ 等应用内打开，这里不能安装。</p>' +
        stepsHtml([
          '点右下角「⋯」或右上角菜单',
          '选「在浏览器中打开」',
          '回到这个页面后再点「添加到桌面」',
        ]) +
        '<div class="pref-actions"><button type="button" class="pref-primary" onclick="closeSheet()">知道了</button></div>' +
        '</div>'
      );
    }

    if (canPrompt()) {
      return (
        '<div class="pref-sheet">' +
        '<p>装到桌面后，打开时没有地址栏，图标就在手机或电脑桌面上，用起来跟 App 一样。</p>' +
        '<p class="cloud-tip">注意：桌面图标用的是独立存储，第一次打开要重新用邮箱登录一次，' +
        '云端账本会自动同步下来。</p>' +
        '<div class="pref-actions">' +
        '<button type="button" class="pref-primary" onclick="Install.prompt()">立即安装</button>' +
        '</div>' +
        '</div>'
      );
    }

    if (p === 'ios') {
      const tip = isSafari()
        ? '按下面两步操作。'
        : '当前不是 Safari。iOS 只能在 Safari 里添加，请先用 Safari 打开这个网址。';
      return (
        '<div class="pref-sheet">' +
        (isSafari()
          ? '<p>' + tip + '</p>'
          : '<p class="cloud-tip warn">' + tip + '</p>') +
        stepsHtml([
          '点屏幕<b>底部中间</b>的分享按钮 ' + shareIcon,
          '在弹出菜单里往下滑，找到「<b>添加到主屏幕</b>」' + addIcon,
          '右上角点「<b>添加</b>」',
        ]) +
        '<p class="cloud-tip">桌面图标用的是独立存储，第一次打开要用邮箱重新登录一次，云端账本会自动同步。</p>' +
        '<div class="pref-actions"><button type="button" class="pref-primary" onclick="closeSheet()">知道了</button></div>' +
        '</div>'
      );
    }

    if (p === 'android') {
      return (
        '<div class="pref-sheet">' +
        '<p>在 ' + browserName() + ' 里按下面操作：</p>' +
        stepsHtml([
          '点右上角的菜单按钮 ' + menuIcon,
          '选「<b>安装应用</b>」或「<b>添加到主屏幕</b>」',
          '确认「安装」',
        ]) +
        '<p class="cloud-tip warn">小米、华为、vivo 等自带浏览器给的「添加到桌面」只是书签快捷方式，' +
        '没有离线能力。请用 <b>Chrome</b> 打开再安装。</p>' +
        '<div class="pref-actions"><button type="button" class="pref-primary" onclick="closeSheet()">知道了</button></div>' +
        '</div>'
      );
    }

    // 桌面浏览器
    return (
      '<div class="pref-sheet">' +
      '<p>在 ' + browserName() + ' 里按下面操作：</p>' +
      stepsHtml([
        '看地址栏右侧，有没有一个<b>显示器带箭头</b>的小图标，点它即可安装',
        '找不到的话，打开浏览器菜单 ' + menuIcon + '，选「<b>安装简课时</b>」或「<b>创建快捷方式</b>」',
      ]) +
      '<p class="cloud-tip">装好后会有一个独立窗口，不再有地址栏。' +
      '它和当前浏览器标签页用的是两套存储，第一次打开要重新登录一次。</p>' +
      '<div class="pref-actions"><button type="button" class="pref-primary" onclick="closeSheet()">知道了</button></div>' +
      '</div>'
    );
  }

  // ---- 对外接口 ----

  function show() {
    if (typeof window.sheet !== 'function') return;
    const title = isInstalled() ? '已安装到桌面' : '安装到桌面';
    window.sheet(title, bodyHtml());
  }

  async function prompt() {
    if (!deferredPrompt) {
      show();
      return false;
    }
    const event = deferredPrompt;
    // 一次性事件，用过即作废
    deferredPrompt = null;
    try {
      event.prompt();
      const choice = await event.userChoice;
      if (choice && choice.outcome === 'accepted') {
        installedNow = true;
        if (typeof window.toast === 'function') window.toast('正在安装…');
      } else {
        if (typeof window.toast === 'function') window.toast('已取消安装，随时可以在设置里再试');
      }
    } catch {
      if (typeof window.toast === 'function') window.toast('安装没有成功，可以按提示手动添加');
    }
    if (typeof window.closeSheet === 'function') window.closeSheet();
    if (typeof window.render === 'function') {
      try { window.render(); } catch { /* 忽略 */ }
    }
    return true;
  }

  // 监听 standalone 变化（部分安卓从桌面打开时会动态触发）
  window.matchMedia('(display-mode: standalone)').addEventListener?.('change', () => {
    if (typeof window.render === 'function') {
      try { window.render(); } catch { /* 忽略 */ }
    }
  });

  window.Install = { show, prompt, isInstalled, canPrompt, statusText, platform };
})();
