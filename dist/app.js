/* 简课时外壳：今日、学生、课表、记录、我的。 */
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
let query = '';
let archived = false;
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
function toast(message, label, callback) {
  clearTimeout(noticeTimer);
  snack.textContent = message;
  if (callback) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => { snack.classList.remove('show'); callback(); };
    snack.append(button);
  }
  snack.classList.add('show');
  noticeTimer = setTimeout(() => snack.classList.remove('show'), callback ? 10000 : 3300);
}
function navigate(next) {
  closeSheet();
  page = next;
  query = '';
  lowOnly = false;
  archived = false;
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
  archived = false;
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
  return '<div class="titleline"><div><div class="eyedate">在读与归档</div><h1>学生</h1></div><button type="button" class="outline" onclick="openStudent()">' + icon('plus') + '添加学生</button></div>' + roster(state);
}
function roster(state) {
  const count = state.students.filter(student => student.archived === archived).length;
  return '<div class="sectionline" id="roster"><h2>' + (archived ? '已归档' : '在读学生') + '</h2><span>' + count + ' 人</span></div>' +
    '<label class="search">' + icon('search') + '<input type="search" placeholder="搜索学生姓名" aria-label="搜索学生姓名" value="' + esc(query) + '" oninput="query=this.value;updateList()"></label>' +
    '<div class="chips"><button type="button" onclick="archived=false;render()" aria-pressed="' + !archived + '">在学</button><button type="button" onclick="archived=true;lowOnly=false;render()" aria-pressed="' + archived + '">已归档</button></div>' +
    (lowOnly ? '<button type="button" class="outline" onclick="lowOnly=false;render()">只看课时不足 · 取消</button>' : '') +
    '<div id="list">' + studentRows(state) + '</div>';
}
function updateList() {
  const list = document.getElementById('list');
  if (list) list.innerHTML = studentRows(Store.get());
}
function studentRows(state) {
  const rows = state.students.filter(student => student.archived === archived && student.name.includes(query) && (!lowOnly || Store.balance(state, student.id) <= state.settings.threshold));
  if (!rows.length) {
    const title = query ? '没有找到这位学生' : lowOnly ? '没有课时不足的学生' : archived ? '没有归档的学生' : '还没有学生';
    const help = !query && !lowOnly && !archived ? '<p>先记下姓名和已经剩下的课时。之后每天在「今日」点已上或请假。</p><button type="button" class="btn-solid" onclick="openStudent()">添加第一位学生</button>' : '';
    return '<div class="empty"><span class="empty-mark">' + icon('students') + '</span><b>' + title + '</b>' + help + '</div>';
  }
  return rows.map(student => {
    const balance = Store.balance(state, student.id);
    const word = balanceWord(balance, state.settings.threshold);
    const recent = state.records.filter(record => record.sid === student.id && record.type === 'lesson' && record.reason !== 'leave').map(record => record.date).sort().pop();
    const tone = (student.name.codePointAt(0) || 0) % 4;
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
    const leave = record.type === 'lesson' && record.reason === 'leave';
    const label = record.type === 'payment' ? '缴费续课' : leave ? '当日请假扣课' : '上课记录';
    const value = record.type === 'lesson' ? '−' + money(record.units) + ' 课时' : '¥' + money(record.amount) + ' · +' + money(record.units + record.gift) + ' 课时';
    return heading + '<button type="button" class="record" onclick="openEntry(\'' + record.sid + '\',\'' + record.type + '\',\'' + record.id + '\')"><span class="record-who">' + icon(leave ? 'leave' : record.type === 'payment' ? 'wallet' : 'taught') + '<span><strong>' + esc(student ? student.name : '未知学生') + '</strong><small>' + label + (record.note ? ' · ' + esc(record.note) : '') + '</small></span></span><b>' + value + '</b></button>';
  }).join('');
  return '<div class="titleline"><div><div class="eyedate">上课与缴费</div><h1>记录</h1></div></div><div class="filters"><select aria-label="筛选学生" onchange="recordStudent=this.value;render()"><option value="">全部学生</option>' + state.students.map(student => '<option value="' + student.id + '" ' + (recordStudent === student.id ? 'selected' : '') + '>' + esc(student.name) + '</option>').join('') + '</select><input aria-label="筛选月份" type="month" value="' + recordMonth + '" onchange="recordMonth=this.value;render()"></div>' + (body || '<div class="empty"><span class="empty-mark">' + icon('records') + '</span><b>没有符合条件的记录</b><p>在今日点「已上」，或在学生页点「消课」「缴费续课」。</p></div>');
}
function render() {
  const state = Store.get();
  if (!state) return;
  document.documentElement.dataset.theme = state.settings.theme;
  const theme = document.querySelector('meta[name="theme-color"]');
  if (theme) theme.content = state.settings.theme === 'dark' ? '#131b16' : '#20553e';
  mode.textContent = document.body.dataset.edition === 'demo' ? '演示课本' : '个人课本';
  const waiting = Engine.unmarked(state, today(), 45).length;
  nav.innerHTML = Object.entries(tabs).map(([key, label]) => {
    const badge = key === 'today' && waiting ? '<i class="nav-badge">' + (waiting > 9 ? '9+' : waiting) + '</i>' : '';
    const described = key === 'today' && waiting ? ' aria-label="今日，' + waiting + ' 节待登记"' : '';
    return '<button type="button"' + described + (key === page ? ' aria-current="page"' : '') + ' onclick="navigate(\'' + key + '\')">' + icon(key) + '<span>' + label + badge + '</span></button>';
  }).join('');
  app.innerHTML = page === 'today' ? Sched.todayHtml(state) : page === 'students' ? studentsPage(state) : page === 'timetable' ? Sched.timetableHtml(state) : page === 'records' ? historyPage(state) : settingsPage();
}

Store.init(document.body.dataset.edition === 'demo').then(render).catch(error => { app.textContent = '无法打开课本：' + error.message; });
window.addEventListener('ledgerchange', render);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => toast('离线资源未准备好，请联网打开一次'));
