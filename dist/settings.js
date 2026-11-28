/* Preferences, local backups and CSV export. No network requests. */
(() => {
  'use strict';

  const demo = document.body.dataset.edition === 'demo';
  const backupType = 'jiankeshi-backup';
  const iconPaths = {
    backup: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
    restore: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18m-11 0v10"/>',
    threshold: '<path d="M18 9a6 6 0 0 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8ZM10 20h4"/>',
    moon: '<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>'
  };

  function icon(name) {
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + iconPaths[name] + '</svg>';
  }
  function row(name, title, caption, fn, end) {
    return '<button type="button" class="pref-row" onclick="' + fn + '"><span class="pref-icon">' + icon(name) + '</span><span class="pref-copy"><b>' + title + '</b>' + (caption ? '<small>' + caption + '</small>' : '') + '</span>' + (end || '<span class="pref-chevron">' + icon('chevron') + '</span>') + '</button>';
  }
  function lastBackup(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return '尚未生成备份';
    return new Date(value).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }
  function backupReminderDue(state = Store.get()) {
    return state.students.length > 0 && (!state.settings.backup || Date.now() - Date.parse(state.settings.backup) >= 30 * 86400000);
  }

  function settingsPage() {
    const s = Store.get();
    const dark = s.settings.theme === 'dark';
    return '<div class="prefs"><section class="pref-panel"><div class="pref-heading"><h2>数据与备份</h2>' +
      (backupReminderDue(s) ? '<span class="pref-badge">建议备份</span>' : '') + '</div>' +
      row('backup', '备份全部数据', '最近备份：' + esc(lastBackup(s.settings.backup)), 'Prefs.backup()') +
      row('restore', '从备份恢复', '选择简课时 JSON 备份文件', 'Prefs.pick()') +
      row('table', '导出 CSV 表格', '学生余额与逐笔流水，供表格软件查看', 'Prefs.csv()') +
      '<input type="file" accept=".json,application/json" id="pref-file" hidden onchange="Prefs.read(this)"></section>' +
      '<section class="pref-panel"><div class="pref-heading"><h2>使用偏好</h2></div>' +
      row('threshold', '课时不足提醒', '剩余 ' + esc(s.settings.threshold) + ' 课时及以下时提醒', 'Prefs.threshold()') +
      row('moon', '深色模式', dark ? '已开启' : '已关闭', 'Prefs.theme()', '<span aria-hidden="true" class="pref-switch ' + (dark ? 'on' : '') + '"><i></i></span>') +
      row('phone', '添加到手机桌面', '安装方式与离线使用说明', 'Prefs.install()') + '</section>' +
      '<p class="pref-foot">学生资料保存在当前浏览器。清除浏览器数据、卸载应用或更换设备可能造成数据丢失，请每月至少备份一次，并将文件保存在安全的位置。</p></div>';
  }

  function download(content, mime, filename) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function filename(label, ext) {
    return '简课时-' + (demo ? '演示-' : '') + label + '-' + today() + '.' + ext;
  }
  async function backup() {
    try {
      const now = new Date().toISOString();
      const s = JSON.parse(JSON.stringify(Store.get()));
      s.settings.backup = now;
      const envelope = { format: backupType, version: 1, created: now, mode: demo ? 'demo' : 'formal', data: s };
      download(JSON.stringify(envelope, null, 2), 'application/json;charset=utf-8', filename('完整备份', 'json'));
      await Store.change(draft => { draft.settings.backup = now; });
      render();
      toast('备份文件已生成，请妥善保存');
    } catch (err) { toast(err.message || '备份失败，请重试'); }
  }
  function csvField(value) {
    if (typeof value === 'number') return String(value);
    let s = String(value ?? '');
    if (/^[\s\uFEFF]*[=+@\-＝＋＠－]/u.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  }
  function csv() {
    const s = Store.get(), lookup = new Map(s.students.map(student => [student.id, student]));
    const rows = [['行类型','学生编号','学生','科目','归档','单节课价格','初始课时','当前余额','联系方式','记录编号','日期','消耗课时','购买课时','赠送课时','实际收款','备注']];
    for (const student of s.students) {
      rows.push(['学生',student.id,student.name,student.subject,student.archived ? '是' : '否',student.price,student.initial,Store.balance(s,student.id),student.contact,'','','','','','',student.note]);
    }
    for (const r of [...s.records].sort((a,b) => a.date.localeCompare(b.date))) {
      const st = lookup.get(r.sid), lesson = r.type === 'lesson';
      rows.push([lesson ? '上课' : '缴费/赠课',r.sid,st.name,st.subject,'','','','','',r.id,r.date,lesson ? r.units : '',lesson ? '' : r.units,lesson ? '' : r.gift,lesson ? '' : r.amount,r.note]);
    }
    download('\uFEFF' + rows.map(line => line.map(csvField).join(',')).join('\r\n'), 'text/csv;charset=utf-8', filename('学生与流水', 'csv'));
    toast('CSV 表格已生成');
  }
  let pending = null, restoreRevision = '';
  function pick() {
    pending = null;
    const file = document.getElementById('pref-file');
    file.value = ''; file.click();
  }
  async function read(input) {
    pending = null;
    const file = input.files[0];
    if (!file) return;
    try {
      const packet = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      if (packet?.format !== backupType || packet.version !== 1 || !['demo','formal'].includes(packet.mode)) throw Error('请选择简课时导出的 JSON 备份文件');
      if (Store.validate(packet.data) === false) throw Error('备份内容不完整');
      const source = packet.mode === 'demo' ? '演示' : '正式';
      pending = packet.data;
      restoreRevision = JSON.stringify(Store.get());
      sheet('核对备份', '<div class="pref-sheet"><p><b>' + esc(file.name) + '</b></p><p>' + source + '版备份含 ' + pending.students.length + ' 名学生、' + pending.records.length + ' 条记录。</p><p>恢复后，当前' + (demo ? '演示' : '正式') + '版中的学生、记录和设置将被整体替换。建议先保存当前数据的备份。</p><button type="button" class="pref-primary" onclick="Prefs.confirmRestore()">继续恢复</button></div>');
    } catch (err) {
      pending = null;
      toast('无法恢复：' + (err instanceof SyntaxError ? '文件格式有误' : err.message));
    }
  }
  function confirmRestore() {
    if (!pending) return;
    sheet('确认替换当前数据？','<div class="pref-sheet"><p>当前版本有 ' + Store.get().students.length + ' 名学生和 ' + Store.get().records.length + ' 条记录。确认后将使用所选备份。</p><div class="pref-actions"><button type="button" onclick="Prefs.cancel()">取消</button><button class="pref-primary" type="button" onclick="Prefs.restore(this)">确认恢复</button></div></div>');
  }
  function cancel() { pending = null; closeSheet(); }
  async function restore(button) {
    if (!pending || button.disabled) return;
    button.disabled = true;
    try {
      if (JSON.stringify(Store.get()) !== restoreRevision) throw Error('当前数据已变化，请重新选择备份并核对');
      await Store.restore(pending, restoreRevision);
      pending = null; closeSheet(); render(); toast('备份已恢复');
    } catch (err) { button.disabled = false; toast(err.message || '恢复失败'); }
  }
  function threshold() {
    sheet('课时不足提醒','<form class="pref-sheet" onsubmit="Prefs.saveThreshold(event)"><label>提醒阈值（课时）<input id="pref-threshold" required type="number" min="0" max="10000" step="0.01" inputmode="decimal" value="' + esc(Store.get().settings.threshold) + '"></label><p>余额大于 0 且低于或等于阈值时显示橙色，余额为 0 或欠课时显示红色。</p><button class="pref-primary">保存提醒设置</button></form>');
  }
  async function saveThreshold(event) {
    event.preventDefault();
    const button = event.target.querySelector('button'), value = document.getElementById('pref-threshold').valueAsNumber;
    if (!Number.isFinite(value) || value < 0 || value > 10000) return;
    button.disabled = true;
    try {
      await Store.change(s => { s.settings.threshold = value; });
      closeSheet(); render(); toast('提醒阈值已保存');
    } catch (err) { button.disabled = false; toast(err.message || '保存失败'); }
  }
  async function theme() {
    try {
      await Store.change(s => { s.settings.theme = s.settings.theme === 'dark' ? 'light' : 'dark'; });
      document.documentElement.dataset.theme = Store.get().settings.theme;
      render();
    } catch (err) { toast(err.message || '保存失败'); }
  }
  function install() {
    sheet('添加到手机桌面','<div class="pref-sheet"><h3>安卓手机</h3><p>使用 Chrome 打开本页，在浏览器菜单中选择「添加到主屏幕」或「安装应用」。</p><h3>iPhone</h3><p>使用 Safari 打开本页，在分享菜单中选择「添加到主屏幕」。</p><h3>离线使用</h3><p>首次联网打开并完成离线缓存后，可断网记课。请固定使用同一入口；如果安装后的数据为空，可用原浏览器的 JSON 备份恢复。</p><button type="button" class="pref-primary" onclick="closeSheet()">知道了</button></div>');
  }
  Object.assign(window, { settingsPage, backupReminderDue, Prefs: { backup, pick, read, confirmRestore, cancel, restore, csv, threshold, saveThreshold, theme, install } });
})();
