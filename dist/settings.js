/* 备份、导出和本机偏好。不上传学生数据。 */
(() => {
  'use strict';
  const demo = document.body.dataset.edition === 'demo';
  const backupType = 'jiankeshi-backup';

  function row(name, title, caption, fn, end) {
    return '<button type="button" class="pref-row" onclick="' + fn + '"><span class="pref-icon">' + icon(name) + '</span><span class="pref-copy"><b>' + title + '</b>' + (caption ? '<small>' + caption + '</small>' : '') + '</span>' + (end || '<span class="pref-chevron">' + icon('arrow') + '</span>') + '</button>';
  }
  function lastBackup(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return '尚未生成备份';
    return new Date(value).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }
  function backupReminderDue(state) {
    const current = state || Store.get();
    return current.students.length > 0 && (!current.settings.backup || Date.now() - Date.parse(current.settings.backup) >= 30 * 86400000);
  }
  function settingsPage() {
    const state = Store.get();
    const dark = state.settings.theme === 'dark';
    const leave = state.settings.sameDayConsumes ? '当天请假扣课时' : '当天请假不扣课时';
    return '<div class="prefs"><section class="pref-panel"><div class="pref-heading"><h2>数据与备份</h2>' +
      (backupReminderDue(state) ? '<span class="pref-badge">建议备份</span>' : '') + '</div>' +
      row('backup', '备份全部数据', '最近备份：' + esc(lastBackup(state.settings.backup)), 'Prefs.backup()') +
      row('restore', '从备份恢复', '可恢复现在的备份，也可恢复旧版 JSON', 'Prefs.pick()') +
      row('table', '导出 CSV 表格', '学生、流水、固定课和课次，供表格查看', 'Prefs.csv()') +
      '<input type="file" accept=".json,application/json" id="pref-file" hidden onchange="Prefs.read(this)"></section>' +
      '<section class="pref-panel"><div class="pref-heading"><h2>上课规则</h2></div>' +
      row('leave', '请假与时间重叠', leave + ' · 每课时 ' + state.settings.minutesPerUnit + ' 分钟', 'Prefs.leave()') +
      row('period', '学期与假期', '寒假暑假可暂停每周固定课', 'goTimetable(\'period\')') +
      row('threshold', '课时不足提醒', '剩余 ' + esc(state.settings.threshold) + ' 课时及以下时提醒', 'Prefs.threshold()') +
      '</section><section class="pref-panel"><div class="pref-heading"><h2>这台设备</h2></div>' +
      row('moon', '深色模式', dark ? '已开启' : '已关闭', 'Prefs.theme()', '<span aria-hidden="true" class="pref-switch ' + (dark ? 'on' : '') + '"><i></i></span>') +
      row('phone', '添加到手机桌面', '安装方式、离线使用和覆盖更新', 'Prefs.install()') +
      '</section><p class="pref-foot">学生、课表、请假和缴费都只在当前浏览器里。清除网站数据、卸载或换设备会丢失，请定期把 JSON 备份存到自己的网盘或电脑。覆盖更新网页文件不会清空这本账。</p></div>';
  }

  function download(content, mime, filename) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function filename(label, ext) {
    return '简课时-' + (demo ? '演示-' : '') + label + '-' + today() + '.' + ext;
  }
  async function backup() {
    try {
      const now = new Date().toISOString();
      const data = JSON.parse(JSON.stringify(Store.get()));
      data.settings.backup = now;
      const envelope = { format: backupType, version: 2, created: now, mode: demo ? 'demo' : 'formal', data };
      download(JSON.stringify(envelope, null, 2), 'application/json;charset=utf-8', filename('完整备份', 'json'));
      await Store.change(draft => { draft.settings.backup = now; });
      render();
      toast('备份文件已生成，请保存到相册、网盘或电脑');
    } catch (error) { toast(error.message || '备份失败，请重试'); }
  }
  function csvField(value) {
    if (typeof value === 'number') return String(value);
    let text = String(value ?? '');
    if (/^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }
  const statusLabel = {
    planned: '未登记', taught: '已上', leave_advance: '提前请假', leave_same_day: '当日请假',
    teacher_cancel: '老师取消', holiday: '假期停课', rescheduled: '已改期'
  };
  const periodLabel = { semester: '学期', winter: '寒假', summer: '暑假', custom: '自定义' };
  function csv() {
    const state = Store.get();
    const lookup = new Map(state.students.map(student => [student.id, student]));
    const header = ['行类型', '学生编号', '学生', '科目', '归档', '单节课价格', '初始课时', '当前余额', '联系方式', '记录编号', '日期', '消耗课时', '购买课时', '赠送课时', '实际收款', '备注', '星期', '上课时间', '课次状态', '是否扣课', '关联记录', '时段名称', '时段类型', '开始日期', '结束日期', '暂停固定课'];
    const blank = () => Array(header.length).fill('');
    const rows = [header];
    state.students.forEach(student => {
      const line = blank();
      line.splice(0, 16, '学生', student.id, student.name, student.subject, student.archived ? '是' : '否', student.price, student.initial, Store.balance(state, student.id), student.contact, '', '', '', '', '', '', student.note);
      rows.push(line);
    });
    state.records.slice().sort((a, b) => a.date.localeCompare(b.date)).forEach(record => {
      const student = lookup.get(record.sid);
      const lesson = record.type === 'lesson';
      const kind = lesson ? (record.reason === 'leave' ? '当日请假扣课' : '上课') : '缴费/赠课';
      const line = blank();
      line.splice(0, 16, kind, record.sid, student.name, student.subject, '', '', '', '', '', record.id, record.date, lesson ? record.units : '', lesson ? '' : record.units, lesson ? '' : record.gift, lesson ? '' : record.amount, record.note);
      rows.push(line);
    });
    state.schedules.forEach(slot => {
      const student = lookup.get(slot.sid);
      const period = state.periods.find(item => item.id === slot.periodId);
      const line = blank();
      line.splice(0, 10, '固定课', slot.sid, student ? student.name : '', student ? student.subject : '', '', '', '', '', '', slot.id);
      line[15] = slot.note;
      line[16] = Engine.weekdayName(slot.weekday);
      line[17] = slot.time;
      line[18] = slot.active ? '启用' : '停用';
      line[21] = period ? period.name : '';
      line[23] = slot.startDate;
      line[24] = slot.endDate;
      line.splice(11, 1, slot.units);
      rows.push(line);
    });
    state.occurrences.forEach(item => {
      const student = lookup.get(item.sid);
      const line = blank();
      line.splice(0, 12, '课次', item.sid, student ? student.name : '', student ? student.subject : '', '', '', '', '', '', item.id, item.date, item.units);
      line[15] = item.note;
      line[17] = item.time;
      line[18] = statusLabel[item.status] || item.status;
      line[19] = item.consumed ? '是' : '否';
      line[20] = item.lessonId;
      rows.push(line);
    });
    state.periods.forEach(period => {
      const line = blank();
      line[0] = '时段';
      line[9] = period.id;
      line[21] = period.name;
      line[22] = periodLabel[period.type] || period.type;
      line[23] = period.start;
      line[24] = period.end;
      line[25] = period.pauseWeekly ? '是' : '否';
      rows.push(line);
    });
    download('\uFEFF' + rows.map(line => line.map(csvField).join(',')).join('\r\n'), 'text/csv;charset=utf-8', filename('学生与课表', 'csv'));
    toast('CSV 已生成，只能查看，不能导回账本');
  }

  let pending = null;
  let restoreRevision = '';
  function pick() {
    pending = null;
    const file = document.getElementById('pref-file');
    file.value = '';
    file.click();
  }
  async function read(input) {
    pending = null;
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const packet = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      if (!packet || packet.format !== backupType || (packet.version !== 1 && packet.version !== 2) || !['demo', 'formal'].includes(packet.mode)) {
        throw new Error('请选择简课时导出的 JSON 备份文件');
      }
      Engine.normalize(packet.data);
      Store.validate(packet.data);
      pending = packet.data;
      restoreRevision = JSON.stringify(Store.get());
      const source = packet.mode === 'demo' ? '演示' : '正式';
      const versionNote = packet.version === 1 ? '这是旧版备份，没有课表。恢复后学生和缴费都在，固定课需要重新排。' : '包含固定课 ' + pending.schedules.length + ' 条、课次 ' + pending.occurrences.length + ' 节、时段 ' + pending.periods.length + ' 个。';
      sheet('核对备份', '<div class="pref-sheet"><p><b>' + esc(file.name) + '</b></p><p>' + source + '版备份，文件版本 ' + packet.version + '。学生 ' + pending.students.length + ' 名，记录 ' + pending.records.length + ' 条。</p><p>' + versionNote + '</p><p>恢复后，当前' + (demo ? '演示' : '正式') + '课本里的内容会被整份替换。另一本（' + (demo ? '正式' : '演示') + '）不受影响。建议先备份现在的数据。</p><button type="button" class="pref-primary" onclick="Prefs.confirmRestore()">继续恢复</button></div>');
    } catch (error) {
      pending = null;
      toast('无法恢复：' + (error instanceof SyntaxError ? '文件格式有误' : error.message));
    }
  }
  function confirmRestore() {
    if (!pending) return;
    const state = Store.get();
    sheet('确认替换当前数据？', '<div class="pref-sheet"><p>当前有 ' + state.students.length + ' 名学生、' + state.records.length + ' 条记录、' + state.schedules.length + ' 条固定课。确认后改用所选备份。</p><div class="pref-actions"><button type="button" onclick="Prefs.cancel()">取消</button><button class="pref-primary" type="button" onclick="Prefs.restore(this)">确认恢复</button></div></div>');
  }
  function cancel() { pending = null; closeSheet(); }
  async function restore(button) {
    if (!pending || button.disabled) return;
    button.disabled = true;
    try {
      if (JSON.stringify(Store.get()) !== restoreRevision) throw new Error('当前数据已变化，请重新选择备份并核对');
      await Store.restore(pending, restoreRevision);
      pending = null;
      closeSheet();
      render();
      toast('备份已恢复');
    } catch (error) { button.disabled = false; toast(error.message || '恢复失败'); }
  }
  function threshold() {
    sheet('课时不足提醒', '<form class="pref-sheet" onsubmit="Prefs.saveThreshold(event)"><label>提醒阈值（课时）<input id="pref-threshold" required type="number" min="0" max="10000" step="0.01" inputmode="decimal" value="' + esc(Store.get().settings.threshold) + '"></label><p>余额大于 0 且低于或等于阈值时，学生列表用橙色并写明「课时不多」。余额为 0 或欠课时用红色，并写明「没有剩余」或「已欠课时」。</p><button class="pref-primary">保存提醒设置</button></form>');
  }
  async function saveThreshold(event) {
    event.preventDefault();
    const button = event.target.querySelector('button');
    const value = document.getElementById('pref-threshold').valueAsNumber;
    if (!Number.isFinite(value) || value < 0 || value > 10000) return;
    button.disabled = true;
    try {
      await Store.change(state => { state.settings.threshold = value; });
      closeSheet();
      render();
      toast('提醒阈值已保存');
    } catch (error) { button.disabled = false; toast(error.message || '保存失败'); }
  }
  function leave() {
    const settings = Store.get().settings;
    const options = [30, 40, 45, 50, 60, 90, 120].map(minutes => '<option value="' + minutes + '"' + (minutes === settings.minutesPerUnit ? ' selected' : '') + '>' + minutes + ' 分钟</option>').join('');
    sheet('请假与时间重叠', '<form class="pref-sheet" onsubmit="Prefs.saveLeave(event)"><label class="checkline"><input id="pref-sameday" type="checkbox"' + (settings.sameDayConsumes ? ' checked' : '') + '> 当天请假仍扣除课时</label><p>上课日还没到的请假：不扣课时，并进入待补。当天请假，以及补记已经过去的请假：按上面这个开关。老师取消不扣课时，并进入待补。假期停课不扣课时，也不进入待补。</p><label>每课时时长<select id="pref-minutes">' + options + '</select></label><p>只用这个时长判断两节课是否重叠，不改变扣掉的课时数。</p><button class="pref-primary">保存规则</button></form>');
  }
  async function saveLeave(event) {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    try {
      const minutes = Number(document.getElementById('pref-minutes').value);
      const sameDay = document.getElementById('pref-sameday').checked;
      await Store.change(state => {
        state.settings.sameDayConsumes = sameDay;
        state.settings.minutesPerUnit = minutes;
      });
      closeSheet();
      render();
      toast('请假规则已保存');
    } catch (error) { button.disabled = false; toast(error.message || '保存失败'); }
  }
  async function theme() {
    try {
      await Store.change(state => { state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark'; });
      render();
    } catch (error) { toast(error.message || '保存失败'); }
  }
  function install() {
    sheet('添加到手机桌面', '<div class="pref-sheet"><h3>安卓手机</h3><p>用 Chrome 打开本页，在浏览器菜单里选择「添加到主屏幕」或「安装应用」。</p><h3>电脑</h3><p>用 Chrome 或 Edge 打开本页，地址栏右侧可以安装。请一直用同一个网址。</p><h3>覆盖更新</h3><p>用新文件覆盖服务器上的旧文件即可。不要清除网站数据。更新后如果画面还是旧的，关掉页面再打开一次。</p><h3>数据是空的</h3><p>多半是换了网址、换了浏览器，或清过网站数据。用原来那台浏览器里导出的 JSON 备份恢复。演示课本和正式课本是两本账。</p><button type="button" class="pref-primary" onclick="closeSheet()">知道了</button></div>');
  }
  window.settingsPage = settingsPage;
  window.backupReminderDue = backupReminderDue;
  window.Prefs = { backup, pick, read, confirmRestore, cancel, restore, csv, threshold, saveThreshold, leave, saveLeave, theme, install };
})();
