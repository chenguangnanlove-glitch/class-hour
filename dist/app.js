/* 简课时外壳：今日、学生、课表、记录、我的（及管理员控制台）。 */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function today() {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
function money(value) {
  return Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
const tabs = { today: '今日', students: '学生', timetable: '课表', records: '记录', me: '我的' };
let page = 'today';
let backTo = 'today';
let query = '';
let studentTab = 'active';
let lowOnly = false;
let recordMonth = '';
let recordStudent = '';
let noticeTimer;

function sheet(title, html) {
  pt.textContent = title;
  pb.innerHTML = html;
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
  const field = pb.querySelector('input, select, textarea');
  if (field) field.focus();
}
function closeSheet() { if (panel.open) panel.close(); }
function toast(message, label, callback, kind) {
  clearTimeout(noticeTimer);
  const tone = kind || (callback ? 'undo' : /失败|无法|没有保存|未完成|有误|请重试/.test(message) ? 'error' : 'ok');
  snack.className = tone;
  snack.replaceChildren();
  const text = document.createElement('span');
  text.textContent = message;
  snack.append(text);
  if (callback) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => { hideToast(); callback(); };
    snack.append(button);
  }
  document.body.classList.add('has-toast');
  snack.classList.add('show');
  noticeTimer = setTimeout(hideToast, callback ? 8000 : 2600);
}
function hideToast() {
  clearTimeout(noticeTimer);
  snack.classList.remove('show');
  document.body.classList.remove('has-toast');
}
function rememberBack() {
  if (page !== 'inbox' && page !== 'guide' && page !== 'admin') backTo = page;
}
function openInbox() {
  closeSheet();
  rememberBack();
  page = 'inbox';
  render();
  window.scrollTo(0, 0);
}
function openGuide() {
  closeSheet();
  rememberBack();
  page = 'guide';
  render();
  window.scrollTo(0, 0);
}
function openAdmin() {
  closeSheet();
  rememberBack();
  page = 'admin';
  render();
  window.scrollTo(0, 0);
}
function showBackupConfirm() {
  closeSheet();
  page = 'me';
  render();
  window.scrollTo(0, 0);
  sheet('导出备份？', '<div class="pref-sheet"><p>将下载一份 JSON。请保存到相册、网盘或电脑。点「导出」才会开始下载。</p><div class="pref-actions"><button type="button" onclick="closeSheet()">取消</button><button type="button" class="pref-primary" onclick="closeSheet();Prefs.backup()">导出</button></div></div>');
}
function goBack() {
  closeSheet();
  page = backTo === 'inbox' || backTo === 'guide' || backTo === 'admin' ? 'today' : backTo;
  render();
  window.scrollTo(0, 0);
}
function navigate(next) {
  closeSheet();
  page = next;
  query = '';
  lowOnly = false;
  studentTab = 'active';
  if (next === 'today') Sched.focusToday();
  render();
  window.scrollTo(0, 0);
}
function goTimetable(mode) {
  closeSheet();
  page = 'timetable';
  if (mode) Sched.setMode(mode);
  render();
  window.scrollTo(0, 0);
}
function showLowStudents() {
  closeSheet();
  page = 'students';
  lowOnly = true;
  studentTab = 'active';
  query = '';
  render();
  window.scrollTo(0, 0);
}
function balanceWord(balance, threshold) {
  if (balance < 0) return { cls: 'red', text: '已欠课时' };
  if (balance === 0) return { cls: 'red', text: '没有剩余' };
  if (balance <= threshold) return { cls: 'amber', text: '课时不多' };
  return { cls: '', text: '剩余课时' };
}
function studentsPage(state) {
  const addLabel = studentTab === 'agency' ? '添加机构' : '添加学生';
  return '<div class="titleline"><div><div class="eyedate">私教、机构与归档</div><h1>学生</h1></div><button type="button" class="outline" onclick="openStudent()">' + icon('plus') + addLabel + '</button></div>' + roster(state);
}
function roster(state) {
  const activeCount = state.students.filter(student => !student.archived && !Engine.isAgency(student)).length;
  const agencyCount = state.students.filter(student => !student.archived && Engine.isAgency(student)).length;
  const archivedCount = state.students.filter(student => student.archived).length;
  const heading = studentTab === 'agency' ? '合作机构' : studentTab === 'archived' ? '已归档' : '在读学生';
  const countText = studentTab === 'agency' ? agencyCount + ' 家' : (studentTab === 'archived' ? archivedCount : activeCount) + ' 人';
  return '<div class="sectionline" id="roster"><h2>' + heading + '</h2><span>' + countText + '</span></div>' +
    '<label class="search" for="student-search">' + icon('search') + '<input id="student-search" name="student-search" type="search" placeholder="搜索学生或机构名称" aria-label="搜索学生或机构名称" value="' + esc(query) + '" oninput="query=this.value;updateList()"></label>' +
    '<div class="chips">' +
      '<button type="button" onclick="studentTab=\'active\';render()" aria-pressed="' + (studentTab === 'active') + '">在学' + (activeCount ? ' ' + activeCount : '') + '</button>' +
      '<button type="button" onclick="studentTab=\'agency\';lowOnly=false;render()" aria-pressed="' + (studentTab === 'agency') + '">机构' + (agencyCount ? ' ' + agencyCount : '') + '</button>' +
      '<button type="button" onclick="studentTab=\'archived\';lowOnly=false;render()" aria-pressed="' + (studentTab === 'archived') + '">已归档' + (archivedCount ? ' ' + archivedCount : '') + '</button>' +
    '</div>' +
    (lowOnly ? '<button type="button" class="outline" style="margin-top:8px" onclick="lowOnly=false;render()">只看课时不足 · 取消</button>' : '') +
    '<div id="list">' + studentRows(state) + '</div>';
}
function updateList() {
  const list = document.getElementById('list');
  if (list) list.innerHTML = studentRows(Store.get());
}
function studentRows(state) {
  const rows = state.students.filter(student => {
    if (studentTab === 'archived') { if (!student.archived) return false; }
    else if (studentTab === 'agency') { if (student.archived || !Engine.isAgency(student)) return false; }
    else { if (student.archived || Engine.isAgency(student)) return false; }
    if (query && !student.name.includes(query)) return false;
    if (lowOnly && (Engine.isAgency(student) || Store.balance(state, student.id) > state.settings.threshold)) return false;
    return true;
  });
  if (!rows.length) {
    const title = query ? '没有找到匹配项' : lowOnly ? '没有课时不足的学生' : studentTab === 'agency' ? '还没有合作机构' : studentTab === 'archived' ? '没有归档记录' : '还没有学生';
    const help = !query && !lowOnly && studentTab !== 'archived'
      ? (studentTab === 'agency'
        ? '<p>1 家机构建 1 个账户，按次记课、月底一键结算工资。</p><button type="button" class="btn-solid" onclick="openStudent(null,\'postpaid\')">添加第一家机构</button>'
        : '<p>先记下姓名和剩下的课时。</p><button type="button" class="btn-solid" onclick="openStudent()">添加第一位学生</button>')
      : '';
    return '<div class="empty"><span class="empty-mark">' + icon('students') + '</span><b>' + title + '</b>' + help + '</div>';
  }
  return rows.map(student => {
    const recent = state.records.filter(record => record.sid === student.id && record.type === 'lesson' && record.reason !== 'leave').map(record => record.date).sort().pop();
    const tone = (student.name.codePointAt(0) || 0) % 4;
    if (Engine.isAgency(student)) {
      const p = Store.pending(state, student.id);
      const mainText = p.units > 0 ? '待结 ' + money(p.units) + ' 节' : '已结清';
      const subText = p.units > 0 ? '约 ¥' + money(p.amount) : (p.paidAmount > 0 ? '已结 ¥' + money(p.paidAmount) : '¥' + money(student.price) + '/节');
      return '<div class="student"><button type="button" class="identity" onclick="openProfile(\'' + student.id + '\')"><span class="avatar tone' + tone + '">' + esc(Array.from(student.name)[0]) + '</span><span class="person"><b>' + esc(student.name) + '</b><small>' + esc(student.subject || '机构课') + ' · ¥' + money(student.price) + '/节' + (recent ? ' · ' + recent.slice(5).replace('-', '/') + ' 记课' : '') + '</small></span></button><div class="bal ' + (p.units > 0 ? 'agency' : '') + '"><b>' + mainText + '</b><small>' + subText + '</small></div>' + (!student.archived ? '<button type="button" class="consume" onclick="openEntry(\'' + student.id + '\',\'lesson\')">记课</button>' : '') + '</div>';
    }
    const balance = Store.balance(state, student.id);
    const word = balanceWord(balance, state.settings.threshold);
    return '<div class="student"><button type="button" class="identity" onclick="openProfile(\'' + student.id + '\')"><span class="avatar tone' + tone + '">' + esc(Array.from(student.name)[0]) + '</span><span class="person"><b>' + esc(student.name) + '</b><small>' + esc(student.subject || '未填科目') + ' · ' + (recent ? recent.slice(5).replace('-', '/') + ' 上课' : '暂无上课记录') + '</small></span></button><div class="bal ' + word.cls + '"><b>' + money(balance) + '</b><small>' + word.text + '</small></div>' + (!student.archived ? '<button type="button" class="consume" onclick="openEntry(\'' + student.id + '\',\'lesson\')">消课</button>' : '') + '</div>';
  }).join('');
}
function historyPage(state) {
  const rows = state.records.filter(record => (!recordMonth || record.date.startsWith(recordMonth)) && (!recordStudent || record.sid === recordStudent)).slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  let last = '';
  const body = rows.map(record => {
    const heading = record.date === last ? '' : '<h3>' + record.date + '</h3>';
    last = record.date;
    const student = state.students.find(item => item.id === record.sid);
    const agency = Engine.isAgency(student);
    const leave = record.type === 'lesson' && record.reason === 'leave';
    const label = agency
      ? (record.type === 'payment' ? '工资结算' : '机构记课')
      : (record.type === 'payment' ? '缴费续课' : leave ? '当日请假扣课' : '上课记录');
    const note = (record.note || '').trim();
    const repeated = !note || note === label || note === '当日请假（扣课时）' || note === '当日请假扣课' || (leave && /当日请假/.test(note));
    const value = agency
      ? (record.type === 'lesson' ? '+' + money(record.units) + ' 课时' : '¥' + money(record.amount) + ' · 结 ' + money(record.units) + ' 课时')
      : (record.type === 'lesson' ? '−' + money(record.units) + ' 课时' : '¥' + money(record.amount) + ' · +' + money(record.units + record.gift) + ' 课时');
    return heading + '<button type="button" class="record" onclick="openEntry(\'' + record.sid + '\',\'' + record.type + '\',\'' + record.id + '\')"><span class="record-who">' + icon(leave ? 'leave' : record.type === 'payment' ? 'wallet' : 'taught') + '<span><strong>' + esc(student ? student.name : '未知学生') + '</strong><small>' + label + (repeated ? '' : ' · ' + esc(note)) + '</small></span></span><b>' + value + '</b></button>';
  }).join('');
  const months = Array.from(new Set(state.records.map(record => record.date.slice(0, 7)))).sort().reverse();
  const monthFilter = '<select id="record-month" name="record-month" aria-label="筛选月份" onchange="recordMonth=this.value;render()"><option value="">全部月份</option>' + months.map(month => '<option value="' + month + '"' + (recordMonth === month ? ' selected' : '') + '>' + month.slice(0, 4) + '年' + Number(month.slice(5)) + '月</option>').join('') + '</select>';
  return '<div class="titleline"><div><div class="eyedate">上课、缴费与结算</div><h1>记录</h1></div></div>' + Sched.statsHtml(state) + '<div class="filters"><select id="record-student" name="record-student" aria-label="筛选学生或机构" onchange="recordStudent=this.value;render()"><option value="">全部学生/机构</option>' + state.students.map(student => '<option value="' + student.id + '" ' + (recordStudent === student.id ? 'selected' : '') + '>' + esc(student.name) + (Engine.isAgency(student) ? '（机构）' : '') + '</option>').join('') + '</select>' + monthFilter + '</div>' + (body || '<div class="empty"><span class="empty-mark">' + icon('records') + '</span><b>没有符合条件的记录</b><p>还没有上课或缴费。</p><button type="button" class="btn-solid" onclick="openGuide()">查看说明</button></div>');
}
function render() {
  const state = Store.get();
  if (!state) return;
  document.documentElement.dataset.theme = state.settings.theme;
  const theme = document.querySelector('meta[name="theme-color"]');
  if (theme) theme.content = state.settings.theme === 'dark' ? '#101318' : '#f4f6f8';
  const cloudUser = typeof Cloud !== 'undefined' ? Cloud.getState().user : null;
  mode.textContent = document.body.dataset.edition === 'demo' ? '演示课本' : cloudUser ? '云端同步' : '个人课本';
  const bell = document.getElementById('bell');
  if (bell) {
    const count = noticeCount(state);
    bell.innerHTML = icon('bell') + (count ? '<i class="bell-count">' + (count > 9 ? '9+' : count) + '</i>' : '');
    bell.setAttribute('aria-label', count ? '通知，' + count + ' 项' : '通知');
  }
  nav.innerHTML = Object.entries(tabs).map(([key, label]) => '<button type="button"' + (key === page ? ' aria-current="page"' : '') + ' onclick="navigate(\'' + key + '\')">' + icon(key) + '<span>' + label + '</span></button>').join('');
  app.innerHTML =
    page === 'today'
      ? Sched.todayHtml(state)
      : page === 'students'
      ? studentsPage(state)
      : page === 'timetable'
      ? Sched.timetableHtml(state)
      : page === 'records'
      ? historyPage(state)
      : page === 'inbox'
      ? Sched.inboxHtml(state)
      : page === 'guide'
      ? guidePage()
      : page === 'admin' && typeof Cloud !== 'undefined'
      ? Cloud.adminPageHtml()
      : settingsPage();
}
function noticeCount(state) {
  let count = 0;
  if (Engine.unmarked(state, today(), 45).length) count += 1;
  if (Engine.makeupQueue(state).length) count += 1;
  if (state.students.some(student => !student.archived && !Engine.isAgency(student) && Store.balance(state, student.id) <= state.settings.threshold)) count += 1;
  if (backupReminderDue(state)) count += 1;
  return count;
}

Store.init(document.body.dataset.edition === 'demo')
  .then(() => {
    render();
    if (typeof Cloud !== 'undefined') Cloud.init();
  })
  .catch(error => { app.textContent = '无法打开课本：' + error.message; });
window.addEventListener('ledgerchange', render);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => toast('离线资源未准备好，请联网打开一次'));
