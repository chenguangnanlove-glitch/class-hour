/* 今日、课表、请假、补课和时段。扣课一律写入原来的上课记录。 */
(() => {
  'use strict';
  const types = { semester: '学期', winter: '寒假', summer: '暑假', custom: '自定义' };
  let focusDate = '';
  let weekAnchor = '';
  let monthCursor = '';
  let statRange = 'week';
  let statPeriodId = '';
  let calMode = 'week';
  let catalog = new Map();
  let busy = false;

  function ensure() {
    const now = today();
    if (!Engine.parseDate(focusDate)) focusDate = now;
    if (!Engine.parseDate(weekAnchor)) weekAnchor = now;
    if (!/^\d{4}-\d{2}$/.test(monthCursor)) monthCursor = now.slice(0, 7);
  }
  function beginPaint() { catalog = new Map(); }
  function remember(item) {
    const key = Engine.itemKey(item);
    catalog.set(key, item);
    return key;
  }
  function longDate(value) {
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(Engine.parseDate(value));
  }
  function monthDay(value) {
    return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(Engine.parseDate(value));
  }
  function statusOf(item, state) {
    return Engine.describeStatus(item, today(), new Date(), state.settings.minutesPerUnit);
  }
  function statusIcon(meta) {
    if (meta.tone === 'taught') return 'taught';
    if (meta.tone === 'leave') return 'leave';
    if (meta.label.startsWith('假期')) return 'holiday';
    if (meta.label.startsWith('老师')) return 'stop';
    if (meta.label.startsWith('已改')) return 'reschedule';
    if (meta.label.includes('补课')) return 'makeup';
    if (meta.label.includes('改期')) return 'reschedule';
    if (meta.label.includes('待登记')) return 'alert';
    return 'clock';
  }
  function avatar(name) {
    const text = Array.from(name || '?')[0] || '?';
    return '<span class="avatar tone' + ((name || '').codePointAt(0) % 4) + '">' + esc(text) + '</span>';
  }
  function endText(item, minutes) {
    const total = Engine.timeToMinutes(item.time) + Number(item.units) * minutes;
    const label = Engine.endLabel(item.time, item.units, minutes);
    return total >= 1440 ? '次日 ' + label : label;
  }
  function run(work) {
    if (busy) return Promise.resolve();
    busy = true;
    return Promise.resolve().then(work).catch(error => toast(error.message || '没有保存成功，请重试。')).finally(() => { busy = false; });
  }
  function confirmSheet(title, message, label, onYes, danger) {
    sheet(title, '<div class="sched-sheet"><p>' + message + '</p><div class="pair"><button type="button" class="btn-ghost" onclick="closeSheet()">取消</button><button type="button" class="' + (danger ? 'btn-danger-fill' : 'btn-solid') + '" id="sheet-yes">' + label + '</button></div></div>');
    document.getElementById('sheet-yes').onclick = () => { closeSheet(); run(onYes); };
  }
  function activeStudents(state) {
    return state.students.filter(student => !student.archived);
  }

  function lessonCard(state, item) {
    const key = remember(item);
    const meta = statusOf(item, state);
    const minutes = state.settings.minutesPerUnit;
    const agency = item.billing === 'postpaid';
    const note = item.note || item.lessonNote || '';
    const charged = item.charged != null && Number(item.charged) !== Number(item.units) ? '<span class="meta-keep">' + (agency ? '已记 ' : '已扣 ') + money(item.charged) + ' 课时</span>' : '';
    const conflict = item.conflict ? '<p class="lesson-warn">' + icon('alert') + '时间重叠</p>' : '';
    let actions = '';
    if (item.status === 'planned') {
      if (agency) {
        actions = '<button type="button" class="btn-solid" data-act="taught" data-key="' + key + '">记 ' + money(item.units) + ' 节</button>' +
          '<button type="button" class="btn-ghost" data-act="open-units" data-key="' + key + '">改节数</button>' +
          '<button type="button" class="btn-ghost icon-btn" data-act="more" data-key="' + key + '" aria-label="更多操作，' + esc(item.studentName) + '">' + icon('more') + '</button>';
      } else {
        actions = '<button type="button" class="btn-solid" data-act="taught" data-key="' + key + '">已上</button>' +
          '<button type="button" class="btn-ghost" data-act="leave" data-key="' + key + '">请假</button>' +
          '<button type="button" class="btn-ghost icon-btn" data-act="more" data-key="' + key + '" aria-label="更多操作，' + esc(item.studentName) + ' ' + item.time + '">' + icon('more') + '</button>';
      }
    } else if (item.status === 'taught') {
      actions = '<button type="button" class="btn-ghost" data-act="clear" data-key="' + key + '">撤销登记</button><button type="button" class="btn-ghost" data-act="open-student" data-sid="' + item.sid + '">' + (agency ? '机构' : '学生') + '</button>';
    } else if (item.status === 'leave_advance' || item.status === 'leave_same_day') {
      actions = (item.makeupNeeded && !item.fulfilledBy ? '<button type="button" class="btn-solid" data-act="open-makeup" data-key="' + key + '">安排补课</button>' : '') +
        '<button type="button" class="btn-ghost" data-act="clear" data-key="' + key + '">撤销请假</button>';
    } else if (item.status === 'rescheduled') {
      actions = '<button type="button" class="btn-ghost" data-act="undo-move" data-key="' + key + '">撤销改期</button>';
    } else {
      actions = '<button type="button" class="btn-ghost" data-act="clear" data-key="' + key + '">恢复这节课</button>';
    }
    const whenHtml = item.time
      ? '<b>' + item.time + '</b><small>至 ' + endText(item, minutes) + '</small>'
      : '<b>' + (agency ? '机构' : '不限') + '</b><small>按节次</small>';
    const balanceMeta = agency
      ? '<span class="meta-keep">待结 ' + money(item.pending ? item.pending.units : 0) + ' 节</span><span class="meta-keep">本次 ' + money(item.units) + ' 节</span>'
      : '<span class="meta-keep">剩余 ' + money(item.balance) + '</span><span class="meta-keep">本节 ' + money(item.units) + ' 课时</span>';
    return '<article class="lesson ' + meta.tone + '"><div class="lesson-when">' + whenHtml + '</div><div class="lesson-who">' + avatar(item.studentName) + '<div class="who-copy"><div class="lesson-title"><strong>' + esc(item.studentName) + '</strong><span class="pill ' + meta.tone + '">' + icon(statusIcon(meta)) + '<span>' + esc(meta.label) + '</span></span></div><p class="lesson-meta"><span class="meta-subject">' + esc(item.subject || (agency ? '机构课' : '未填科目')) + '</span>' + balanceMeta + charged + '</p>' + (note ? '<p class="lesson-note">' + esc(note) + '</p>' : '') + conflict + '</div></div><div class="lesson-actions">' + actions + '</div></article>';
  }

  function metrics(state, date) {
    const isToday = date === today();
    const taught = state.records.filter(record => record.type === 'lesson' && record.reason !== 'leave' && record.date === date).reduce((sum, record) => Engine.round2(sum + record.units), 0);
    const day = Engine.generateDay(state, date);
    const coming = day.filter(item => item.status === 'planned').length;
    const leave = day.filter(item => item.status === 'leave_advance' || item.status === 'leave_same_day').length;
    return '<div class="metrics"><section class="metric primary"><label>' + icon('taught') + (isToday ? '今日已上' : '这天已上') + '</label><strong>' + money(taught) + '<small>课时</small></strong><svg class="rings" viewBox="0 0 100 100" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="89" cy="95" r="34"/><circle cx="89" cy="95" r="45"/><circle cx="89" cy="95" r="56"/><circle cx="89" cy="95" r="67"/><circle cx="89" cy="95" r="78"/></g></svg></section><section class="metric"><label>' + icon('clock') + '将到</label><strong>' + coming + '<small>节</small></strong></section><section class="metric"><label>' + icon('leave') + '请假</label><strong>' + leave + '<small>节</small></strong></section></div>';
  }
  function pauseBanner(state, date) {
    const info = Engine.pauseInfo(state, date);
    if (!info.pausing.length) return '';
    return '<p class="pause-note">' + icon('holiday') + esc(info.pausing.map(period => period.name).join('、')) + ' · 每周固定课已暂停</p>';
  }
  function backupBanner(state) {
    if (!backupReminderDue(state)) return '';
    const never = !state.settings.backup;
    return '<button type="button" class="alert backup-alert" data-act="backup">' + icon('backup') + '<span><b>' + (never ? '还没有备份' : '该备份了') + '</b><small>' + (never ? '学生已经在这台设备里，请先导出 JSON' : '距离上次备份已超过 30 天') + '</small></span>' + icon('arrow') + '</button>';
  }
  function lowBanner(state) {
    const low = state.students.filter(student => !student.archived && !Engine.isAgency(student) && Store.balance(state, student.id) <= state.settings.threshold);
    if (!low.length) return '';
    return '<button type="button" class="alert" data-act="show-low">' + icon('bell') + '<span><b>' + low.length + ' 位学生课时不足</b><small>' + esc(low.slice(0, 2).map(student => student.name).join('、')) + '</small></span>' + icon('arrow') + '</button>';
  }

  function currentRange(state) {
    const now = today();
    if (statRange === 'today') return { from: now, to: now, label: '今日' };
    if (statRange === 'week') {
      const start = Engine.mondayOf(now);
      return { from: start, to: Engine.addDays(start, 6), label: '本周' };
    }
    if (statRange === 'month') {
      const anchor = (monthCursor || now.slice(0, 7)) + '-01';
      const bounds = Engine.monthBounds(anchor);
      return { from: bounds[0], to: bounds[1], label: '本月' };
    }
    const period = state.periods.find(item => item.id === statPeriodId) || state.periods[0];
    if (!period) return null;
    return { from: period.start, to: period.end, label: period.name, period };
  }
  function statsPanel(state) {
    const chips = ['today', 'week', 'month', 'period'].map(key => {
      const label = { today: '今日', week: '本周', month: '本月', period: '时段' }[key];
      return '<button type="button" data-act="stat-range" data-range="' + key + '" aria-pressed="' + (statRange === key) + '">' + label + '</button>';
    }).join('');
    let extra = '';
    if (statRange === 'period' && !state.periods.length) {
      return '<section class="statboard"><div class="sectionline"><h2>课时与实收</h2></div><div class="chips" role="tablist" aria-label="统计范围">' + chips + '</div><div class="empty"><span class="empty-mark">' + icon('period') + '</span><b>还没有时段</b><p>先看今日、本周或本月。</p><button type="button" class="btn-solid" data-act="open-period">添加时段</button></div></section>';
    }
    if (statRange === 'period') {
      extra = '<label class="inline-field">选择时段<select data-act="pick-period" aria-label="选择时段" onchange="Sched.pickPeriod(this.value)">' + state.periods.map(period => '<option value="' + period.id + '"' + (period.id === (statPeriodId || state.periods[0].id) ? ' selected' : '') + '>' + esc(period.name) + '</option>').join('') + '</select></label>';
    }
    if (statRange === 'month') {
      extra = '<label class="inline-field">统计月份<input type="month" aria-label="统计月份" value="' + esc(monthCursor) + '" onchange="Sched.pickMonth(this.value)"></label>';
    }
    const range = currentRange(state);
    const stat = Engine.stats(state, range.from, range.to);
    const ag = Engine.agencySummary(state);
    const blank = !stat.planned && !stat.taught && !stat.leaveCount && !stat.income && !stat.lessonCount;
    const numbers = blank
      ? '<p class="daynote">这段没有课时或实收。</p>'
      : '<div class="statgrid"><article><span>' + icon('repeat') + '计划</span><strong>' + money(stat.planned) + '<small>课时</small></strong></article><article><span>' + icon('taught') + '已上</span><strong>' + money(stat.taught) + '<small>课时</small></strong></article><article><span>' + icon('leave') + '请假</span><strong>' + stat.leaveCount + '<small>次</small></strong></article><article><span>' + icon('wallet') + '实收</span><strong>' + money(stat.income) + '<small>元</small></strong></article></div>';
    const agencyBar = ag.count > 0
      ? '<div class="statgrid-agency"><span>' + icon('wallet') + '机构当前待结</span><strong>¥' + money(ag.amount) + '<small>共 ' + money(ag.units) + ' 节未结</small></strong></div>'
      : '';
    const chart = !blank && statRange === 'month' ? '<div class="trendcard"><p>上课 ' + stat.lessonCount + ' 次 · 活跃账户 ' + stat.active + ' 个</p><div class="bars">' + bars(stat) + '</div><small><span>' + Number(range.from.slice(8)) + ' 日</span><span>' + Number(range.to.slice(8)) + ' 日</span></small></div>' : (!blank ? '<p class="stat-foot">上课 ' + stat.lessonCount + ' 次 · 活跃账户 ' + stat.active + ' 个</p>' : '');
    return '<section class="statboard"><div class="sectionline"><h2>课时与实收</h2><span>' + esc(range.label) + '</span></div><div class="chips" role="tablist" aria-label="统计范围">' + chips + '</div>' + extra + numbers + agencyBar + chart + '</section>';
  }
  function bars(stat) {
    const dates = Engine.daysInRange(stat.from, stat.to);
    const values = dates.map(() => 0);
    stat.payments.forEach(payment => {
      const index = dates.indexOf(payment.date);
      if (index >= 0) values[index] += payment.amount;
    });
    const max = Math.max(1, ...values);
    return values.map((amount, index) => '<i title="' + Number(dates[index].slice(8)) + '日 ¥' + money(amount) + '" style="height:' + Math.max(3, amount / max * 100) + '%"></i>').join('');
  }

  function todayHtml(state) {
    ensure();
    beginPaint();
    const date = focusDate;
    const isToday = date === today();
    const items = Engine.generateDay(state, date);
    const coming = items.filter(item => item.status !== 'rescheduled');
    const paused = Engine.pauseInfo(state, date).pausing.length > 0;
    const missed = Engine.unmarked(state, today(), 45).filter(item => item.date !== date).slice().reverse();
    const missedHtml = missed.length
      ? '<section class="pending-block"><div class="sectionline"><h2>待登记</h2><span class="count-pill">' + missed.length + ' 节过去的课</span></div>' + missed.slice(0, 6).map(item => lessonCard(state, item)).join('') + (missed.length > 6 ? '<button type="button" class="text-btn" onclick="openInbox()">其余在通知里</button>' : '') + '</section>'
      : '';
    const emptyLine = paused ? '这天的每周固定课已暂停。' : (state.schedules.length ? '这一天没有排课。' : '还没有每周固定课。');
    const emptyAction = state.schedules.length
      ? '<button type="button" class="btn-solid" onclick="openGuide()">查看说明</button>'
      : '<button type="button" class="btn-solid" data-act="goto-slots">设置每周固定课</button>';
    const list = coming.length
      ? items.map(item => lessonCard(state, item)).join('')
      : '<div class="empty"><span class="empty-mark">' + icon('timetable') + '</span><b>' + (isToday ? '今天没有课' : '这一天没有课') + '</b><p>' + emptyLine + '</p>' + emptyAction + '</div>';
    const copy = coming.length ? '<button type="button" class="text-btn" data-act="copy-day" data-date="' + date + '">' + icon('copy') + '复制</button>' : '';
    const todayTitle = missed.length && coming.length ? '<div class="sectionline"><h2>' + (isToday ? '今天的课' : '这一天的课') + '</h2>' + copy + '</div>' : '';
    return '<div class="today-main"><div class="titleline"><div><div class="eyedate">' + longDate(date) + '</div><h1>' + (isToday ? '今天' : monthDay(date)) + '</h1></div><div class="title-actions"><button type="button" class="btn-ghost daynav" data-act="shift-day" data-delta="-1" aria-label="前一天">' + icon('chevron-left') + '<span>前一天</span></button>' + (isToday ? '' : '<button type="button" class="btn-ghost daynav" data-act="focus-today">今天</button>') + '<button type="button" class="btn-ghost daynav" data-act="shift-day" data-delta="1" aria-label="后一天"><span>后一天</span>' + icon('arrow') + '</button></div></div>' +
      (missed.length ? '' : (coming.length ? '<div class="summary-row"><span></span>' + copy + '</div>' : '')) +
      pauseBanner(state, date) + missedHtml + todayTitle + list + '</div>';
  }
  function queueRow(item) {
    const key = remember(item);
    const meta = item.status === 'leave_advance' ? '提前请假' : item.status === 'teacher_cancel' ? '老师取消' : '未扣课的请假';
    return '<div class="queue-row">' + avatar(item.studentName) + '<span class="who-copy"><b>' + esc(item.studentName) + (item.archived ? ' · 已归档' : '') + '</b><small>' + monthDay(item.date) + ' ' + item.time + ' · ' + meta + ' · ' + money(item.units) + ' 课时</small></span><button type="button" class="btn-soft" data-act="open-makeup" data-key="' + key + '">安排补课</button></div>';
  }

  function tools() {
    return '<div class="toolrow"><button type="button" class="outline" data-act="open-slot">' + icon('repeat') + '固定课</button><button type="button" class="outline" data-act="open-once">' + icon('plus') + '单次课</button><button type="button" class="outline" data-act="open-copy">' + icon('copy') + '复制一周</button><button type="button" class="outline" data-act="open-batch">' + icon('period') + '批量排课</button></div>';
  }
  function dayHint(summary) {
    if (!summary.count) return '';
    if (summary.leave && !summary.planned && !summary.taught && !summary.stop) return '请假';
    if (summary.taught === summary.count) return '已上';
    return summary.count + '节';
  }
  function weekHtml(state) {
    const monday = Engine.mondayOf(weekAnchor);
    const sunday = Engine.addDays(monday, 6);
    const names = new Set();
    let blocks = '';
    let rail = '';
    for (let offset = 0; offset < 7; offset += 1) {
      const date = Engine.addDays(monday, offset);
      Engine.pauseInfo(state, date).pausing.forEach(period => names.add(period.name));
      const items = Engine.generateDay(state, date);
      const summary = Engine.summarizeDay(state, date);
      const isToday = date === today();
      rail += '<button type="button" class="day-tab' + (isToday ? ' is-today' : '') + '" data-act="jump-day" data-date="' + date + '" aria-label="' + longDate(date) + '"><small>' + (isToday ? '今' : Engine.weekdayName(Engine.weekday(date)).slice(1)) + '</small><b>' + Number(date.slice(8)) + '</b><small>' + (dayHint(summary) || '—') + '</small></button>';
      const conflict = items.some(item => item.conflict) ? '<span class="day-flag">' + icon('alert') + '时间重叠</span>' : '';
      const body = items.length ? items.map(item => lessonCard(state, item)).join('') : '<p class="day-empty">' + (Engine.pauseInfo(state, date).pausing.length ? '固定课已暂停' : '没有课') + '</p>';
      blocks += '<section class="dayblock" id="day-' + date + '"><div class="sectionline"><h2>' + (isToday ? '今天 · ' : '') + Engine.weekdayName(Engine.weekday(date)) + ' ' + monthDay(date) + '</h2>' + conflict + '</div>' + body + '</section>';
    }
    const pause = names.size ? '<p class="pause-note">' + icon('holiday') + esc(Array.from(names).join('、')) + ' · 这几日的每周固定课已暂停</p>' : '';
    return '<div class="weekbar"><button type="button" class="btn-ghost icon-btn" data-act="shift-week" data-delta="-1" aria-label="上一周">' + icon('chevron-left') + '</button><div><b>' + monthDay(monday) + ' – ' + monthDay(sunday) + '</b><button type="button" class="text-btn" data-act="this-week">回到本周</button></div><button type="button" class="btn-ghost icon-btn" data-act="shift-week" data-delta="1" aria-label="下一周">' + icon('arrow') + '</button></div>' + pause + '<div class="weekdays" role="tablist" aria-label="本周日期">' + rail + '</div>' + blocks + slotList(state);
  }
  function monthHtml(state) {
    const anchor = monthCursor + '-01';
    const bounds = Engine.monthBounds(anchor);
    const cells = Engine.monthGrid(anchor);
    const head = ['一', '二', '三', '四', '五', '六', '日'].map(day => '<span>' + day + '</span>').join('');
    const grid = cells.map(date => {
      const summary = Engine.summarizeDay(state, date);
      const outside = date < bounds[0] || date > bounds[1];
      const isToday = date === today();
      return '<button type="button" class="' + (outside ? 'is-out' : '') + (isToday ? ' is-today' : '') + '" data-act="pick-month-day" data-date="' + date + '" aria-pressed="' + (date === focusDate) + '" aria-label="' + longDate(date) + ' ' + (dayHint(summary) || '没有课') + '"><b>' + Number(date.slice(8)) + '</b><small>' + (dayHint(summary) || '') + '</small></button>';
    }).join('');
    const items = Engine.generateDay(state, focusDate);
    return '<div class="weekbar"><button type="button" class="btn-ghost icon-btn" data-act="shift-month" data-delta="-1" aria-label="上个月">' + icon('chevron-left') + '</button><div><b>' + Number(monthCursor.slice(0, 4)) + '年' + Number(monthCursor.slice(5)) + '月</b></div><button type="button" class="btn-ghost icon-btn" data-act="shift-month" data-delta="1" aria-label="下个月">' + icon('arrow') + '</button></div><div class="monthhead">' + head + '</div><div class="monthgrid">' + grid + '</div><p class="legend"><span class="pill come">' + icon('clock') + '<span>将到或待登记</span></span><span class="pill taught">' + icon('taught') + '<span>已上</span></span><span class="pill leave">' + icon('leave') + '<span>请假</span></span><span class="pill stop">' + icon('stop') + '<span>停课</span></span></p><div class="sectionline"><h2>' + longDate(focusDate) + '</h2></div>' + pauseBanner(state, focusDate) + (items.length ? items.map(item => lessonCard(state, item)).join('') : '<p class="day-empty">这一天没有课。</p>');
  }
  function periodHtml(state) {
    if (!state.periods.length) {
      return '<div class="empty"><span class="empty-mark">' + icon('period') + '</span><b>还没有时段</b><p>放寒暑假前再添加。</p><button type="button" class="btn-solid" data-act="open-period">添加时段</button></div>';
    }
    const cards = state.periods.slice().sort((a, b) => a.start.localeCompare(b.start)).map(period => {
      const stat = Engine.stats(state, period.start, period.end);
      return '<article class="period-card"><div class="lesson-title"><strong>' + esc(period.name) + '</strong><span class="pill ' + (period.pauseWeekly ? 'stop' : 'come') + '">' + icon(period.pauseWeekly ? 'holiday' : 'repeat') + '<span>' + (period.pauseWeekly ? '固定课暂停' : '固定课照常') + '</span></span></div><p>' + types[period.type] + ' · ' + period.start + ' 至 ' + period.end + '</p><div class="mini-stats"><span>计划 ' + money(stat.planned) + '</span><span>已上 ' + money(stat.taught) + '</span><span>请假 ' + stat.leaveCount + ' 次</span><span>实收 ¥' + money(stat.income) + '</span></div><div class="pair"><button type="button" class="btn-ghost" data-act="open-period" data-id="' + period.id + '">编辑</button><button type="button" class="btn-soft" data-act="batch-period" data-id="' + period.id + '">排这个时段的课</button></div></article>';
    }).join('');
    return cards + '<button type="button" class="btn-solid block" data-act="open-period">添加时段</button>';
  }
  function slotList(state) {
    const slots = state.schedules.slice().sort((a, b) => a.weekday - b.weekday || (a.time || '99:99').localeCompare(b.time || '99:99'));
    if (!slots.length) {
      return '<section id="slots"><div class="sectionline"><h2>每周固定课</h2></div><div class="empty"><span class="empty-mark">' + icon('repeat') + '</span><b>还没有固定时间</b><p>设一次星期和课时（机构课可不填时间）。</p><button type="button" class="btn-solid" data-act="open-slot">添加固定课</button></div></section>';
    }
    const rows = slots.map(slot => {
      const student = state.students.find(item => item.id === slot.sid);
      const period = state.periods.find(item => item.id === slot.periodId);
      const began = slot.startDate ? ('从 ' + Number(slot.startDate.slice(5, 7)) + '月' + Number(slot.startDate.slice(8)) + '日开始') : '';
      const detail = [student ? student.subject : '', money(slot.units) + ' 课时', slot.active ? '' : '已停用', period ? '只在' + period.name : '', began].filter(Boolean).join(' · ');
      const whenLabel = Engine.weekdayName(slot.weekday) + (slot.time ? ' ' + slot.time : ' · 不限时段');
      return '<button type="button" class="pref-row" data-act="open-slot" data-id="' + slot.id + '"><span class="pref-icon">' + icon('repeat') + '</span><span class="pref-copy"><b>' + esc(student ? student.name : '未知学生') + ' · ' + whenLabel + '</b><small>' + esc(detail) + '</small></span>' + icon('arrow') + '</button>';
    }).join('');
    return '<section id="slots" class="slot-panel"><div class="sectionline"><h2>每周固定课</h2><span>' + slots.length + ' 条</span></div>' + rows + '</section>';
  }
  function timetableHtml(state) {
    ensure();
    beginPaint();
    const modes = [['week', '周'], ['month', '月'], ['period', '时段']];
    const switcher = '<div class="chips" role="tablist" aria-label="课表范围">' + modes.map(([key, label]) => '<button type="button" data-act="cal-mode" data-mode="' + key + '" aria-pressed="' + (calMode === key) + '">' + label + '</button>').join('') + '</div>';
    const body = calMode === 'month' ? monthHtml(state) : calMode === 'period' ? periodHtml(state) : weekHtml(state);
    return '<div class="titleline"><div><div class="eyedate">周课表为主</div><h1>课表</h1></div></div>' + switcher + (calMode === 'period' ? '' : tools()) + body;
  }

  function unitBox(value, agency) {
    const text = String(value);
    const presets = agency ? ['1', '2', '3', '4', '6'] : ['0.5', '1', '1.5', '2'];
    const custom = !presets.includes(text);
    return '<div class="kf-field" data-unit-wrap><span>' + (agency ? '节数' : '课时') + '</span><div class="kf-chips" role="group">' + presets.concat('custom').map(item => '<button type="button" data-unit="' + item + '" aria-pressed="' + ((item === text) || (item === 'custom' && custom)) + '">' + (item === 'custom' ? '自定义' : item) + '</button>').join('') + '</div><div data-custom ' + (custom ? '' : 'hidden') + '><input name="units" inputmode="decimal" type="number" min="0.01" max="24" step="0.01" value="' + esc(text) + '" aria-label="自定义课时"></div></div>';
  }
  function bindUnits(form) {
    const box = form.querySelector('[data-custom]');
    const input = form.elements.units;
    form.querySelectorAll('[data-unit]').forEach(button => {
      button.onclick = () => {
        form.querySelectorAll('[data-unit]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
        const custom = button.dataset.unit === 'custom';
        box.hidden = !custom;
        if (!custom) input.value = button.dataset.unit;
        else input.focus();
      };
    });
  }
  function studentOptions(state, selected) {
    const students = state.students.filter(student => !student.archived || student.id === selected);
    if (!students.length) return '';
    return '<label class="kf-field"><span>学生 / 机构</span><select name="sid" required>' + students.map(student => '<option value="' + student.id + '"' + (student.id === selected ? ' selected' : '') + '>' + esc(student.name) + (Engine.isAgency(student) ? '（机构）' : '') + (student.archived ? '（已归档）' : '') + '</option>').join('') + '</select></label>';
  }
  function needStudent(state) {
    if (activeStudents(state).length) return false;
    sheet('先添加学生', '<div class="sched-sheet"><p>固定课和单次课都要挂在学生名下。余额仍从原来的账本计算。</p><button type="button" class="btn-solid" onclick="closeSheet();openStudent()">添加学生</button></div>');
    return true;
  }

  function syncScheduleAgencyUI(form, state, isNew) {
    const sid = form.elements.sid && form.elements.sid.value;
    const student = state.students.find(s => s.id === sid);
    const agency = Engine.isAgency(student);
    const timeInput = form.elements.time;
    const timeLabel = form.querySelector('[data-time-label]');
    if (timeInput) {
      timeInput.required = !agency;
      if (isNew && agency && timeInput.value === '16:00') timeInput.value = '';
      if (isNew && !agency && !timeInput.value) timeInput.value = '16:00';
    }
    if (timeLabel) {
      timeLabel.textContent = agency ? '开始时间（选填，留空则只按节次排课）' : '开始时间';
    }
    const wrap = form.querySelector('[data-unit-wrap]');
    if (wrap) {
      const curVal = isNew && agency && form.elements.units.value === '1' ? 4 : (Number(form.elements.units.value) || (agency ? 4 : 1));
      wrap.outerHTML = unitBox(curVal, agency);
      bindUnits(form);
    }
  }

  function openSlot(id, sid) {
    const state = Store.get();
    if (!id && needStudent(state)) return;
    const slot = id ? state.schedules.find(item => item.id === id) : null;
    if (id && !slot) { toast('这条固定课已变更，请重新打开。'); return; }
    const defaultSid = sid || (activeStudents(state)[0] || {}).id || '';
    const defaultAgency = Engine.isAgency(state.students.find(s => s.id === defaultSid));
    const current = slot || { sid: defaultSid, weekday: Engine.weekday(today()), time: defaultAgency ? '' : '16:00', units: defaultAgency ? 4 : 1, startDate: today(), endDate: '', periodId: '', active: true, note: '' };
    const curAgency = Engine.isAgency(state.students.find(s => s.id === current.sid));
    const periods = state.periods.map(period => '<option value="' + period.id + '"' + (period.id === current.periodId ? ' selected' : '') + '>只在「' + esc(period.name) + '」内上课</option>').join('');
    sheet(slot ? '编辑固定课' : '每周固定课', '<form class="sched-sheet" id="slot-form"><p class="sheet-lead">设一次即可。机构课可不填时间，只排机构名、星期和默认节数。</p>' +
      studentOptions(state, current.sid) +
      '<label class="kf-field"><span>星期</span><select name="weekday">' + [1, 2, 3, 4, 5, 6, 7].map(day => '<option value="' + day + '"' + (day === current.weekday ? ' selected' : '') + '>' + Engine.weekdayName(day) + '</option>').join('') + '</select></label>' +
      '<label class="kf-field"><span data-time-label>' + (curAgency ? '开始时间（选填，留空则只按节次排课）' : '开始时间') + '</span><input name="time" type="time" ' + (curAgency ? '' : 'required ') + 'step="300" value="' + esc(current.time) + '"></label>' +
      unitBox(current.units, curAgency) +
      '<details><summary>起止日期和所属时段（可选）</summary><label class="kf-field"><span>从哪天开始</span><input name="startDate" type="date" value="' + esc(current.startDate) + '"></label><p class="kf-info">这一天之前不会自动排课，避免把过去几周都变成待登记。留空则不限制，近 45 天里没点过的都会列出来。</p><label class="kf-field"><span>到哪天结束</span><input name="endDate" type="date" value="' + esc(current.endDate) + '"></label><label class="kf-field"><span>什么时候出现</span><select name="periodId"><option value="">平时出现；遇到「暂停固定课」的时段会停</option>' + periods + '</select></label><label class="checkline"><input name="active" type="checkbox"' + (current.active ? ' checked' : '') + '> 启用这条固定课</label></details>' +
      '<p class="kf-error" role="alert" hidden></p><button class="btn-solid" type="submit">保存固定课</button>' +
      (slot ? '<button type="button" class="btn-danger" id="slot-delete">删除这条固定课</button>' : '') + '</form>');
    const form = document.getElementById('slot-form');
    bindUnits(form);
    if (form.elements.sid) {
      form.elements.sid.addEventListener('change', () => syncScheduleAgencyUI(form, Store.get(), !slot));
    }
    const snapshot = slot ? JSON.parse(JSON.stringify(slot)) : null;
    form.onsubmit = event => {
      event.preventDefault();
      run(() => saveSlot(new FormData(form), snapshot, false));
    };
    const remove = document.getElementById('slot-delete');
    if (remove) remove.onclick = () => confirmSheet('删除每周固定课', '之后每周不再自动出现。已经上过、请过假和缴过费的记录都保留。', '删除固定课', () => Store.change(draft => {
      const currentSlot = draft.schedules.find(item => item.id === slot.id);
      if (!currentSlot || JSON.stringify(currentSlot) !== JSON.stringify(snapshot)) throw new Error('固定课已在其他页面修改，请关闭后重新打开。');
      draft.schedules = draft.schedules.filter(item => item.id !== slot.id);
    }).then(() => { render(); toast('已删除固定课'); }), true);
  }
  function overlapsSlot(state, next, ignoreId) {
    if (!next.time) return null;
    const start = Engine.timeToMinutes(next.time);
    const length = next.units * state.settings.minutesPerUnit;
    return state.schedules.find(slot => slot.id !== ignoreId && slot.active && next.active && slot.time && slot.sid === next.sid && slot.weekday === next.weekday &&
      Engine.timeToMinutes(slot.time) < start + length && start < Engine.timeToMinutes(slot.time) + slot.units * state.settings.minutesPerUnit);
  }
  function saveSlot(data, snapshot, force) {
    const sid = String(data.get('sid') || '');
    const student = Store.get().students.find(item => item.id === sid);
    const agency = Engine.isAgency(student);
    const time = String(data.get('time') || '').trim().slice(0, 5);
    if (time ? !Engine.validTime(time) : !agency) throw new Error('请填写开始时间。');
    const next = {
      id: snapshot ? snapshot.id : Engine.uid(),
      sid: String(data.get('sid') || ''),
      weekday: Number(data.get('weekday')),
      time,
      units: Engine.round2(Number(data.get('units'))),
      startDate: String(data.get('startDate') || ''),
      endDate: String(data.get('endDate') || ''),
      periodId: String(data.get('periodId') || ''),
      active: data.get('active') === 'on',
      note: snapshot ? snapshot.note : ''
    };
    if (!(next.units > 0)) throw new Error('课时要大于 0。');
    if (next.startDate && next.endDate && next.startDate > next.endDate) throw new Error('结束日期要晚于或等于开始日期。');
    const hit = overlapsSlot(Store.get(), next, snapshot && snapshot.id);
    if (hit && !force) {
      const student = Store.get().students.find(item => item.id === next.sid);
      confirmSheet('这一天已有固定课', esc(student ? student.name : '这位学生') + ' 的 ' + Engine.weekdayName(next.weekday) + ' 已有 ' + hit.time + '。两节课的时间可能重叠，仍要保存吗？', '仍然保存', () => saveSlot(data, snapshot, true));
      return;
    }
    return Store.change(state => {
      if (snapshot) {
        const current = state.schedules.find(item => item.id === snapshot.id);
        if (!current || JSON.stringify(current) !== JSON.stringify(snapshot)) throw new Error('固定课已在其他页面修改，请关闭后重新打开。');
        Object.assign(current, next);
      } else state.schedules.push(next);
    }).then(() => { closeSheet(); render(); toast('每周固定课已保存'); });
  }

  function openOnce(date) {
    const state = Store.get();
    if (needStudent(state)) return;
    const first = activeStudents(state)[0];
    const firstAgency = Engine.isAgency(first);
    sheet('单次课', '<form class="sched-sheet" id="once-form"><p class="sheet-lead">只加这一天，不改每周固定课。</p>' + studentOptions(state, '') +
      '<label class="kf-field"><span>日期</span><input name="date" type="date" required value="' + esc(date || focusDate || today()) + '"></label>' +
      '<label class="kf-field"><span data-time-label>' + (firstAgency ? '开始时间（选填，留空则只按节次排课）' : '开始时间') + '</span><input name="time" type="time" ' + (firstAgency ? '' : 'required ') + 'step="300" value="' + (firstAgency ? '' : '16:00') + '"></label>' + unitBox(firstAgency ? 4 : 1, firstAgency) +
      '<p class="kf-error" role="alert" hidden></p><button class="btn-solid" type="submit">添加这一节</button></form>');
    const form = document.getElementById('once-form');
    bindUnits(form);
    if (form.elements.sid) {
      form.elements.sid.addEventListener('change', () => syncScheduleAgencyUI(form, Store.get(), true));
    }
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        const data = new FormData(form);
        const sid = String(data.get('sid'));
        const agency = Engine.isAgency(Store.get().students.find(s => s.id === sid));
        const when = String(data.get('date') || '');
        const time = String(data.get('time') || '').trim().slice(0, 5);
        const units = Engine.round2(Number(data.get('units')));
        const timeOk = time ? Engine.validTime(time) : agency;
        if (!Engine.parseDate(when) || !timeOk || !(units > 0)) throw new Error('请把日期、时间和课时填完整。');
        if (time) warnConflict(stateNow(), sid, when, time, units, null);
        await Store.change(draft => {
          draft.occurrences.push(extra({ id: Engine.uid(), sid, date: when, time, units, note: '单次课' }));
        });
        closeSheet();
        render();
        toast('已添加单次课');
      });
    };
  }
  function extra(partial) {
    return Object.assign({
      id: '', sid: '', date: '', time: '', units: 1, scheduleId: '', origin: 'extra', status: 'planned',
      consumed: false, lessonId: '', makeupNeeded: false, makeupOf: '', fulfilledBy: '', rescheduleTo: '',
      rescheduleTime: '', movedFrom: '', lessonOwned: false, note: ''
    }, partial);
  }
  function stateNow() { return Store.get(); }
  function warnConflict(state, sid, date, time, units, ignoreKey) {
    if (!time) return null;
    const minutes = state.settings.minutesPerUnit;
    const start = Engine.timeToMinutes(time);
    const hit = Engine.generateDay(state, date).find(item => {
      if (ignoreKey && Engine.itemKey(item) === ignoreKey) return false;
      if (!item.time || (item.status !== 'planned' && item.status !== 'taught')) return false;
      const other = Engine.timeToMinutes(item.time);
      return other < start + units * minutes && start < other + item.units * minutes;
    });
    return hit;
  }

  function openReschedule(item) {
    const key = remember(item);
    const agency = item.billing === 'postpaid';
    sheet('改期', '<form class="sched-sheet" id="move-form"><p>只改 <b>' + esc(item.studentName) + '</b> 这一节。下周的固定时间不变。</p><label class="kf-field"><span>改到哪一天</span><input name="date" type="date" required value="' + item.date + '"></label><label class="kf-field"><span>' + (agency ? '时间（选填）' : '时间') + '</span><input name="time" type="time" ' + (agency ? '' : 'required ') + 'step="300" value="' + esc(item.time) + '"></label><p class="lesson-warn" id="move-warn" hidden>' + icon('alert') + '<span></span></p><button class="btn-solid" type="submit">保存改期</button></form>');
    const form = document.getElementById('move-form');
    const warn = document.getElementById('move-warn');
    const paint = () => {
      const time = String(form.time.value || '').slice(0, 5);
      const hit = Engine.parseDate(form.date.value) && Engine.validTime(time) ? warnConflict(Store.get(), item.sid, form.date.value, time, item.units, key) : null;
      warn.hidden = !hit;
      if (hit) warn.querySelector('span').textContent = '和时间重叠：' + hit.studentName + ' ' + hit.time;
    };
    form.date.onchange = paint;
    form.time.onchange = paint;
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        const toDate = form.date.value;
        const toTime = String(form.time.value || '').slice(0, 5);
        const fresh = catalog.get(key) || item;
        await Store.change(draft => { Engine.reschedule(draft, fresh, { occurrenceId: Engine.uid(), extraId: Engine.uid(), toDate, toTime }); });
        closeSheet();
        render();
        toast('已改期，只动了这一节');
      });
    };
  }
  function openUnits(item) {
    const agency = item.billing === 'postpaid';
    sheet(agency ? '临时改本次节数' : '只改这一节', '<form class="sched-sheet" id="unit-form"><p>' + esc(item.studentName) + ' ' + item.date + (item.time ? ' ' + item.time : '') + '。不影响以后每周的固定排课。</p>' + unitBox(item.units, agency) + '<button class="btn-solid" type="submit">保存本次节数</button></form>');
    const form = document.getElementById('unit-form');
    bindUnits(form);
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        await Store.change(draft => { Engine.setUnits(draft, item, Number(form.elements.units.value), Engine.uid()); });
        closeSheet();
        render();
        toast('已改这一节的课时');
      });
    };
  }
  function openMore(item) {
    const key = remember(item);
    const rows = [
      ['open-reschedule', 'reschedule', '改期', '只移动这一节，每周固定时间不变'],
      ['stop', 'stop', '老师取消', '不扣课时，并记入待补'],
      ['holiday-stop', 'holiday', '假期停课', '不扣课时，也不进入待补'],
      ['open-units', 'clock', '只改这一节的课时', '不改以后每周的课时']
    ];
    const html = rows.map(([act, glyph, title, help]) => '<button type="button" class="pref-row" data-act="' + act + '" data-key="' + key + '"><span class="pref-icon">' + icon(glyph) + '</span><span class="pref-copy"><b>' + title + '</b><small>' + help + '</small></span></button>').join('');
    const extraDelete = item.origin === 'extra' ? '<button type="button" class="pref-row danger-row" data-act="delete-extra" data-key="' + key + '"><span class="pref-icon">' + icon('stop') + '</span><span class="pref-copy"><b>删除这节单次课</b><small>每周固定课不会被删掉</small></span></button>' : '';
    sheet('这节课', '<div class="sheet-list"><p class="sheet-lead">' + esc(item.studentName) + ' · ' + item.date + ' ' + item.time + ' · ' + money(item.units) + ' 课时' + (item.conflict ? ' · 时间重叠' : '') + '</p>' + html + extraDelete + '</div>');
  }
  function openMakeup(item) {
    const occurrenceId = item.occurrenceId;
    sheet('安排补课', '<form class="sched-sheet" id="make-form"><p>为 <b>' + esc(item.studentName) + '</b> 另排一节。排上之后，这条待补就销掉；还没上的时候可以删掉，它会回到待补。</p><label class="kf-field"><span>补课日期</span><input name="date" type="date" required value="' + today() + '"></label><label class="kf-field"><span>时间</span><input name="time" type="time" required step="300" value="' + (item.time || '16:00') + '"></label>' + unitBox(item.units) + '<p class="lesson-warn" id="make-warn" hidden>' + icon('alert') + '<span></span></p><button class="btn-solid" type="submit">保存补课</button></form>');
    const form = document.getElementById('make-form');
    bindUnits(form);
    const warn = document.getElementById('make-warn');
    const paint = () => {
      const time = String(form.time.value || '').slice(0, 5);
      const units = Number(form.elements.units.value);
      const hit = Engine.parseDate(form.date.value) && Engine.validTime(time) ? warnConflict(Store.get(), item.sid, form.date.value, time, units, '') : null;
      warn.hidden = !hit;
      if (hit) warn.querySelector('span').textContent = '和时间重叠：' + hit.studentName + ' ' + hit.time + '。仍可保存。';
    };
    form.date.onchange = paint;
    form.time.onchange = paint;
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        await Store.change(draft => {
          Engine.scheduleMakeup(draft, occurrenceId, {
            extraId: Engine.uid(),
            date: form.date.value,
            time: String(form.time.value || '').slice(0, 5),
            units: Number(form.elements.units.value)
          });
        });
        closeSheet();
        render();
        toast('补课已排上，待补里这一条已销');
      });
    };
  }

  function openPeriod(id) {
    const state = Store.get();
    const period = id ? state.periods.find(item => item.id === id) : null;
    if (id && !period) { toast('这个时段已变更。'); return; }
    const current = period || { name: '', type: 'semester', start: today(), end: Engine.addDays(today(), 120), pauseWeekly: false };
    sheet(period ? '编辑时段' : '添加时段', '<form class="sched-sheet" id="period-form"><label class="kf-field"><span>名称</span><input name="name" required maxlength="40" value="' + esc(current.name) + '" placeholder="例如：2026 秋季学期"></label><label class="kf-field"><span>类型</span><select name="type" id="period-type">' + Object.entries(types).map(([key, label]) => '<option value="' + key + '"' + (key === current.type ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label><label class="kf-field"><span>开始</span><input name="start" type="date" required value="' + current.start + '"></label><label class="kf-field"><span>结束</span><input name="end" type="date" required value="' + current.end + '"></label><label class="checkline"><input name="pause" type="checkbox" id="period-pause"' + (current.pauseWeekly ? ' checked' : '') + '> 暂停每周固定课</label><p class="kf-info">学期一般不暂停。寒假、暑假一般暂停，假期里的课另外排。</p><button class="btn-solid" type="submit">保存时段</button>' + (period ? '<button type="button" class="btn-danger" id="period-delete">删除时段</button>' : '') + '</form>');
    const form = document.getElementById('period-form');
    const type = document.getElementById('period-type');
    const pause = document.getElementById('period-pause');
    let pauseTouched = !!period;
    pause.onchange = () => { pauseTouched = true; };
    type.onchange = () => {
      if (!form.name.value || Object.values(types).some(label => form.name.value.endsWith(label))) {
        const year = (form.start.value || today()).slice(0, 4);
        form.name.value = year + ' ' + types[type.value];
      }
      if (!pauseTouched) pause.checked = type.value !== 'semester';
    };
    const snapshot = period ? JSON.parse(JSON.stringify(period)) : null;
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        const next = {
          id: snapshot ? snapshot.id : Engine.uid(),
          name: form.name.value.trim(),
          type: form.type.value,
          start: form.start.value,
          end: form.end.value,
          pauseWeekly: pause.checked
        };
        if (!next.name) throw new Error('请填写时段名称。');
        if (next.start > next.end) throw new Error('结束日期要晚于或等于开始日期。');
        await Store.change(draft => {
          if (snapshot) {
            const currentPeriod = draft.periods.find(item => item.id === snapshot.id);
            if (!currentPeriod || JSON.stringify(currentPeriod) !== JSON.stringify(snapshot)) throw new Error('时段已在其他页面修改，请重新打开。');
            Object.assign(currentPeriod, next);
          } else draft.periods.push(next);
        });
        statPeriodId = next.id;
        closeSheet();
        render();
        toast('时段已保存');
      });
    };
    const remove = document.getElementById('period-delete');
    if (remove) remove.onclick = () => confirmSheet('删除时段', '删除后，这段日期不再暂停固定课，也不再出现在统计里。已经上过的记录还在。', '删除时段', () => Store.change(draft => {
      if (draft.schedules.some(slot => slot.periodId === period.id)) throw new Error('还有固定课绑在这个时段上。请先编辑那些固定课。');
      draft.periods = draft.periods.filter(item => item.id !== period.id);
    }).then(() => { if (statPeriodId === period.id) statPeriodId = ''; render(); toast('已删除时段'); }), true);
  }

  function openBatch(preset) {
    const state = Store.get();
    if (needStudent(state)) return;
    const start = (preset && preset.start) || today();
    const end = (preset && preset.end) || Engine.addDays(today(), 6);
    sheet('批量排课', '<form class="sched-sheet" id="batch-form"><p class="sheet-lead">按选中的星期各加一节单次课，不改每周固定课。</p>' + studentOptions(state, '') +
      '<div class="kf-split"><label class="kf-field"><span>从</span><input name="start" type="date" required value="' + start + '"></label><label class="kf-field"><span>到</span><input name="end" type="date" required value="' + end + '"></label></div>' +
      '<fieldset class="checks"><legend>哪些星期</legend>' + [1, 2, 3, 4, 5, 6, 7].map(day => '<label><input type="checkbox" name="weekday" value="' + day + '"' + (day <= 5 ? ' checked' : '') + '>' + Engine.weekdayName(day) + '</label>').join('') + '</fieldset>' +
      '<label class="kf-field"><span>时间</span><input name="time" type="time" required step="300" value="10:00"></label>' + unitBox(1) +
      '<p id="batch-count" class="kf-info"></p><button class="btn-solid" type="submit">添加这些课</button></form>');
    const form = document.getElementById('batch-form');
    bindUnits(form);
    const count = document.getElementById('batch-count');
    const paint = () => {
      try {
        const dates = batchDates(form);
        count.textContent = dates.length ? '将添加 ' + dates.length + ' 节单次课。' : '这个范围内没有选中的星期。';
      } catch (error) { count.textContent = error.message; }
    };
    form.onchange = paint;
    paint();
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        const dates = batchDates(form);
        if (!dates.length) throw new Error('没有可添加的日期。');
        if (dates.length > 40) throw new Error('一次最多添加 40 节，请缩短日期。');
        const sid = String(new FormData(form).get('sid'));
        const time = String(form.time.value).slice(0, 5);
        const units = Engine.round2(Number(form.elements.units.value));
        let undo;
        await Store.change(draft => {
          const ids = dates.map(() => Engine.uid());
          undo = { recordIds: [], snapshots: ids.map(id => ({ id, json: null })) };
          dates.forEach((date, index) => draft.occurrences.push(extra({ id: ids[index], sid, date, time, units, note: '批量排课' })));
        });
        closeSheet();
        render();
        toast('已添加 ' + dates.length + ' 节', '撤销', () => run(() => Store.change(draft => Engine.revert(draft, undo)).then(() => { render(); toast('已撤销批量排课'); })));
      });
    };
  }
  function batchDates(form) {
    const start = form.start.value;
    const end = form.end.value;
    if (!Engine.parseDate(start) || !Engine.parseDate(end)) throw new Error('请填写开始和结束日期。');
    if (start > end) throw new Error('结束日期要晚于或等于开始日期。');
    const chosen = new Set(Array.from(form.querySelectorAll('input[name=weekday]:checked')).map(input => Number(input.value)));
    if (!chosen.size) return [];
    return Engine.daysInRange(start, end).filter(date => chosen.has(Engine.weekday(date)));
  }
  function openCopy() {
    const source = Engine.mondayOf(weekAnchor || today());
    sheet('复制一周', '<form class="sched-sheet" id="copy-form"><p>把 <b>' + monthDay(source) + '</b> 这一周里将要上或已经上过的课，按星期复制到另一周，变成单次课。固定课本身不变。适合把平常的一周抄进假期。</p><label class="kf-field"><span>复制到哪一周（选那周任意一天）</span><input name="target" type="date" required value="' + Engine.addDays(source, 7) + '"></label><p id="copy-count" class="kf-info"></p><button class="btn-solid" type="submit">复制过去</button></form>');
    const form = document.getElementById('copy-form');
    const count = document.getElementById('copy-count');
    const paint = () => {
      if (!Engine.parseDate(form.target.value)) { count.textContent = ''; return; }
      count.textContent = '大约会新增 ' + previewCopy(Store.get(), source, Engine.mondayOf(form.target.value)) + ' 节。已有同一时间的单次课会跳过。';
    };
    form.target.onchange = paint;
    paint();
    form.onsubmit = event => {
      event.preventDefault();
      run(async () => {
        const target = Engine.mondayOf(form.target.value);
        let result;
        await Store.change(draft => { result = Engine.copyWeek(draft, source, target, Engine.uid); });
        closeSheet();
        weekAnchor = target;
        calMode = 'week';
        render();
        toast(result.count ? '已复制 ' + result.count + ' 节' : '没有可复制的新课', result.count ? '撤销' : '', result.count ? () => run(() => Store.change(draft => Engine.revert(draft, result.undo)).then(() => { render(); toast('已撤销复制'); })) : undefined);
      });
    };
  }
  function previewCopy(state, sourceMonday, targetMonday) {
    let count = 0;
    for (let offset = 0; offset < 7; offset += 1) {
      const from = Engine.addDays(sourceMonday, offset);
      const to = Engine.addDays(targetMonday, offset);
      Engine.generateDay(state, from).forEach(item => {
        if (!item.active || (item.status !== 'planned' && item.status !== 'taught')) return;
        const exists = state.occurrences.some(row => row.origin === 'extra' && row.sid === item.sid && row.date === to && row.time === item.time && row.status !== 'rescheduled');
        if (!exists) count += 1;
      });
    }
    return count;
  }

  function profileHtml(sid) {
    const state = Store.get();
    const slots = state.schedules.filter(slot => slot.sid === sid).sort((a, b) => a.weekday - b.weekday || (a.time || '99:99').localeCompare(b.time || '99:99'));
    const rows = slots.map(slot => '<button type="button" class="pref-row" data-act="open-slot" data-id="' + slot.id + '" data-sid="' + sid + '"><span class="pref-icon">' + icon('repeat') + '</span><span class="pref-copy"><b>' + Engine.weekdayName(slot.weekday) + (slot.time ? ' ' + slot.time : '') + ' · ' + money(slot.units) + ' 课时</b><small>' + (slot.active ? '每周自动出现' : '已停用') + '</small></span></button>').join('');
    return '<section class="profile-slots"><h4>每周固定课</h4>' + (rows || '<p class="kf-info">还没有固定排课。</p>') + '<button type="button" class="btn-solid" data-act="open-slot" data-sid="' + sid + '">添加固定课</button></section>';
  }

  async function commitTeach(item, linkId, confirmedDebt) {
    if (item.date > today()) throw new Error('还没到这一天，不能记已上。可以先请假或改期。');
    const agency = item.billing === 'postpaid';
    const seen = agency ? 0 : Store.balance(Store.get(), item.sid);
    if (!agency && !linkId && item.units > seen && !confirmedDebt) {
      confirmSheet('课时不够', '剩余 ' + money(seen) + ' 课时，记上之后会欠 ' + money(Engine.round2(item.units - seen)) + ' 课时。', '仍然记已上', () => commitTeach(item, '', true));
      return;
    }
    let undo;
    await Store.change(draft => {
      if (!agency && !linkId) {
        const balance = Engine.balance(draft, item.sid);
        if (item.units > balance && balance !== seen) throw new Error('余额已变化，请重新确认。');
      }
      undo = Engine.markTaught(draft, item, { occurrenceId: Engine.uid(), recordId: Engine.uid(), linkRecordId: linkId || '', note: '' }).undo;
    });
    closeSheet();
    render();
    const label = linkId ? '已关联到今天已有的记录' : (agency ? '已记 ' : '已上 ') + money(item.units) + ' 课时';
    toast(label, '撤销', () => run(() => Store.change(draft => Engine.revert(draft, undo)).then(() => { render(); toast('已撤销'); })));
  }
  function teach(item) {
    if (item.date > today()) throw new Error('还没到这一天，不能记已上。可以先请假或改期。');
    const links = Engine.unlinkedLessons(Store.get(), item.sid, item.date);
    if (links.length) {
      const key = remember(item);
      sheet('今天已有消课', '<div class="sched-sheet"><p>' + esc(item.studentName) + ' 在 ' + item.date + ' 已经有未关联到课表的上课记录。关联就不会再扣一次。</p>' +
        links.map(record => '<button type="button" class="pref-row" data-act="link-taught" data-key="' + key + '" data-record="' + record.id + '"><span class="pref-icon">' + icon('taught') + '</span><span class="pref-copy"><b>关联 ' + money(record.units) + ' 课时</b><small>' + esc(record.note || '无备注') + '</small></span></button>').join('') +
        '<button type="button" class="btn-ghost" data-act="teach-new" data-key="' + key + '">不关联，再记一笔</button></div>');
      return;
    }
    return commitTeach(item, '', false);
  }
  async function leave(item) {
    const plan = Engine.leavePlan(Store.get(), item.date, today());
    const seen = Store.balance(Store.get(), item.sid);
    if (plan.consume && item.units > seen) {
      confirmSheet('当天请假会扣课', '按当前规则，当天请假扣除 ' + money(item.units) + ' 课时。剩余只有 ' + money(seen) + '。', '确认请假并扣课', () => leaveNow(item));
      return;
    }
    await leaveNow(item);
  }
  async function leaveNow(item) {
    let result;
    const seen = Store.balance(Store.get(), item.sid);
    await Store.change(draft => {
      const plan = Engine.leavePlan(draft, item.date, today());
      const balance = Engine.balance(draft, item.sid);
      if (plan.consume && item.units > balance && balance !== seen) throw new Error('余额已变化，请重新确认。');
      result = Engine.markLeave(draft, item, { occurrenceId: Engine.uid(), recordId: Engine.uid(), today: today() });
    });
    const text = result.plan.status === 'leave_advance'
      ? '已记提前请假，未扣课时，已加入待补'
      : result.plan.consume ? '已记当日请假，并扣除 ' + money(item.units) + ' 课时' : '已记当日请假，未扣课时，已加入待补';
    render();
    toast(text, '撤销', () => run(() => Store.change(draft => Engine.revert(draft, result.undo)).then(() => { render(); toast('已撤销请假'); })));
  }
  async function stop(item, kind) {
    let undo;
    await Store.change(draft => { undo = Engine.markStop(draft, item, { occurrenceId: Engine.uid(), kind }).undo; });
    render();
    toast(kind === 'holiday' ? '已记假期停课，未扣课时' : '已记老师取消，未扣课时，已加入待补', '撤销', () => run(() => Store.change(draft => Engine.revert(draft, undo)).then(() => { render(); toast('已撤销'); })));
  }
  async function clear(item) {
    let undo;
    await Store.change(draft => { undo = Engine.clearMark(draft, item).undo; });
    render();
    toast('已撤销这次登记', '撤销', () => run(() => Store.change(draft => Engine.revert(draft, undo)).then(() => { render(); toast('已恢复登记'); })));
  }
  function copyDay(date) {
    const state = Store.get();
    const lines = [longDate(date)];
    Engine.generateDay(state, date).forEach(item => {
      const meta = statusOf(item, state);
      lines.push((item.time ? item.time + ' ' : '[不限时] ') + item.studentName + ' ' + money(item.units) + '课时 ' + meta.label);
    });
    if (lines.length === 1) lines.push('没有安排');
    const text = lines.join('\n');
    const done = () => toast('已复制，可以粘贴到微信');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => showCopy(text));
    } else showCopy(text);
  }
  function showCopy(text) {
    sheet('复制安排', '<div class="sched-sheet"><p>选中下面的文字即可复制。这只是一段文字，不会发给家长。</p><textarea class="copybox" readonly>' + esc(text) + '</textarea></div>');
    const area = pb.querySelector('textarea');
    area.focus();
    area.select();
  }

  function inboxHtml(state) {
    ensure();
    beginPaint();
    const blocks = [];
    const missed = Engine.unmarked(state, today(), 45).slice().reverse();
    if (missed.length) {
      const shown = missed.slice(0, 12);
      blocks.push('<section class="inbox-block"><h2>待登记 · ' + missed.length + '</h2>' + shown.map(item => lessonCard(state, item)).join('') + (missed.length > shown.length ? '<p class="section-help">更早的课在课表里按日期补记。</p>' : '') + '</section>');
    }
    const queue = Engine.makeupQueue(state);
    if (queue.length) blocks.push('<section class="inbox-block"><h2>待补 · ' + queue.length + '</h2>' + queue.map(queueRow).join('') + '</section>');
    const low = state.students.filter(student => !student.archived && !Engine.isAgency(student) && Store.balance(state, student.id) <= state.settings.threshold);
    if (low.length) {
      blocks.push('<button type="button" class="notice-row" data-act="show-low"><span class="notice-mark warn">' + icon('bell') + '</span><span><b>' + low.length + ' 位学生课时不足</b><small>' + esc(low.slice(0, 3).map(student => student.name).join('、')) + '</small></span>' + icon('arrow') + '</button>');
    }
    if (backupReminderDue(state)) {
      const never = !state.settings.backup;
      blocks.push('<button type="button" class="notice-row" data-act="backup"><span class="notice-mark">' + icon('backup') + '</span><span><b>' + (never ? '还没有备份' : '该备份了') + '</b><small>' + (never ? '导出一份 JSON，存到自己的网盘或电脑' : '距离上次备份已超过 30 天') + '</small></span>' + icon('arrow') + '</button>');
    }
    const body = blocks.length ? blocks.join('') : '<div class="empty"><span class="empty-mark">' + icon('bell') + '</span><b>没有需要处理的事</b><p>待登记、待补、课时不足和备份会出现在这里。</p></div>';
    return '<div class="subhead"><button type="button" class="text-btn" onclick="goBack()">' + icon('chevron-left') + '返回</button><h1>通知</h1></div><p class="daynote">只留下需要你处理的几件事。</p>' + body;
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const act = button.dataset.act;
    const item = button.dataset.key ? catalog.get(button.dataset.key) : null;
    if (button.dataset.key && !item) { toast('这节课刚刚更新了，请再点一次。'); render(); return; }
    const acts = {
      'shift-day': () => { focusDate = Engine.addDays(focusDate, Number(button.dataset.delta)); render(); },
      'focus-today': () => { focusDate = today(); render(); },
      'shift-week': () => { weekAnchor = Engine.addDays(weekAnchor, Number(button.dataset.delta) * 7); render(); },
      'this-week': () => { weekAnchor = today(); focusDate = today(); render(); },
      'jump-day': () => {
        const block = document.getElementById('day-' + button.dataset.date);
        if (block) block.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      'shift-month': () => {
        const parts = monthCursor.split('-').map(Number);
        const date = new Date(parts[0], parts[1] - 1 + Number(button.dataset.delta), 1, 12);
        monthCursor = Engine.dateKey(date).slice(0, 7);
        focusDate = monthCursor + '-01';
        render();
      },
      'pick-month-day': () => { focusDate = button.dataset.date; monthCursor = focusDate.slice(0, 7); render(); },
      'cal-mode': () => { calMode = button.dataset.mode; render(); },
      'stat-range': () => { statRange = button.dataset.range; render(); },
      'goto-slots': () => { goTimetable('week'); setTimeout(() => { const slots = document.getElementById('slots'); if (slots) slots.scrollIntoView({ block: 'start' }); }, 30); },
      backup: () => Prefs.askBackup(),
      'show-low': () => showLowStudents(),
      'copy-day': () => copyDay(button.dataset.date),
      'open-student': () => openProfile(button.dataset.sid),
      'open-slot': () => openSlot(button.dataset.id || '', button.dataset.sid || ''),
      'open-once': () => openOnce(focusDate),
      'open-copy': () => openCopy(),
      'open-batch': () => openBatch(),
      'open-period': () => openPeriod(button.dataset.id || ''),
      'batch-period': () => {
        const period = Store.get().periods.find(row => row.id === button.dataset.id);
        if (period) openBatch({ start: period.start, end: period.end });
      },
      taught: () => teach(item),
      'teach-new': () => commitTeach(item, '', false),
      'link-taught': () => commitTeach(item, button.dataset.record, false),
      leave: () => leave(item),
      more: () => openMore(item),
      'open-reschedule': () => openReschedule(item),
      'open-units': () => openUnits(item),
      'open-makeup': () => openMakeup(item),
      stop: () => stop(item, 'teacher_cancel'),
      'holiday-stop': () => stop(item, 'holiday'),
      clear: () => clear(item),
      'undo-move': () => Store.change(draft => { Engine.cancelReschedule(draft, item); }).then(() => { render(); toast('已撤销改期'); }),
      'delete-extra': () => confirmSheet('删除这节单次课', '如果它是补课，原来的待补会回来。每周固定课不受影响。', '删除', () => Store.change(draft => { Engine.removeExtra(draft, item.occurrenceId); }).then(() => { render(); toast('已删除'); }), true)
    };
    if (!acts[act]) return;
    run(() => acts[act]());
  });

  window.Sched = {
    todayHtml, timetableHtml, profileHtml, inboxHtml, statsHtml: statsPanel,
    focusToday() { focusDate = today(); }, setMode(mode) { calMode = mode; },
    pickPeriod(id) { statPeriodId = id; render(); }, pickMonth(value) { if (value) { monthCursor = value; render(); } }
  };
})();
