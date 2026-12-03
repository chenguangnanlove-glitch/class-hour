/* 课表与账本的纯计算。不碰 IndexedDB，也不碰页面。 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Engine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const STATUSES = ['planned', 'taught', 'leave_advance', 'leave_same_day', 'teacher_cancel', 'holiday', 'rescheduled'];
  const PERIOD_TYPES = ['semester', 'winter', 'summer', 'custom'];

  function pad(n) { return String(n).padStart(2, '0'); }

  function dateKey(date) {
    return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  }

  function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + 'T12:00:00');
    if (Number.isNaN(+date) || dateKey(date) !== value) return null;
    return date;
  }

  function addDays(value, days) {
    const date = parseDate(value);
    if (!date) throw new Error('日期无效。');
    date.setDate(date.getDate() + days);
    return dateKey(date);
  }

  function weekday(value) {
    const js = parseDate(value).getDay();
    return js === 0 ? 7 : js;
  }

  function weekdayName(n) { return WEEKDAY_NAMES[n] || ''; }

  function mondayOf(value) { return addDays(value, 1 - weekday(value)); }

  function monthBounds(value) {
    const date = parseDate(value);
    const start = dateKey(new Date(date.getFullYear(), date.getMonth(), 1, 12));
    const end = dateKey(new Date(date.getFullYear(), date.getMonth() + 1, 0, 12));
    return [start, end];
  }

  function daysInRange(from, to) {
    const out = [];
    if (!parseDate(from) || !parseDate(to) || from > to) return out;
    let cursor = from;
    while (cursor <= to) {
      out.push(cursor);
      if (out.length > 800) throw new Error('一次最多查看约两年的日期。');
      cursor = addDays(cursor, 1);
    }
    return out;
  }

  function monthGrid(value) {
    const [start, end] = monthBounds(value);
    const cells = [];
    let cursor = mondayOf(start);
    while (cursor <= end || weekday(cursor) !== 1) {
      cells.push(cursor);
      cursor = addDays(cursor, 1);
      if (cells.length > 42) break;
    }
    while (cells.length && weekday(cells[cells.length - 1]) !== 7) cells.push(addDays(cells[cells.length - 1], 1));
    return cells;
  }

  function round2(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function validNumber(value, maximum) {
    maximum = maximum == null ? 1e9 : maximum;
    return Number.isFinite(value) && value >= 0 && value <= maximum &&
      Math.abs(value * 100 - Math.round(value * 100)) < 0.0001;
  }

  function validTime(value) {
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  function timeToMinutes(value) {
    const parts = value.split(':');
    return Number(parts[0]) * 60 + Number(parts[1]);
  }

  function endLabel(time, units, minutesPerUnit) {
    const total = timeToMinutes(time) + Math.round(Number(units) * Number(minutesPerUnit));
    return pad(Math.floor(total / 60) % 24) + ':' + pad(total % 60);
  }

  function rangesOverlap(startA, durationA, startB, durationB) {
    return startA < startB + durationB && startB < startA + durationA;
  }

  function isText(value, max) {
    return typeof value === 'string' && value.length <= (max == null ? 10000 : max);
  }

  function isId(value) {
    return isText(value, 128) && /^[A-Za-z0-9_-]+$/.test(value);
  }

  function uid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = (typeof crypto !== 'undefined' && crypto.getRandomValues)
      ? crypto.getRandomValues(new Uint8Array(16))
      : Uint8Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
    return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  }

  function defaultSettings() {
    return { threshold: 2, backup: '', theme: 'light', sameDayConsumes: true, minutesPerUnit: 60 };
  }

  function fresh() {
    return { students: [], records: [], schedules: [], occurrences: [], periods: [], settings: defaultSettings() };
  }

  function normalize(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
    if (!Array.isArray(state.schedules)) state.schedules = [];
    if (!Array.isArray(state.occurrences)) state.occurrences = [];
    if (!Array.isArray(state.periods)) state.periods = [];
    if (!state.settings || typeof state.settings !== 'object' || Array.isArray(state.settings)) state.settings = defaultSettings();
    const settings = state.settings;
    if (!Number.isFinite(settings.threshold)) settings.threshold = 2;
    if (settings.backup == null) settings.backup = '';
    if (settings.theme !== 'light' && settings.theme !== 'dark') settings.theme = 'light';
    if (typeof settings.sameDayConsumes !== 'boolean') settings.sameDayConsumes = true;
    if (!Number.isFinite(settings.minutesPerUnit)) settings.minutesPerUnit = 60;
    if (Array.isArray(state.students)) {
      state.students.forEach(student => {
        if (student && typeof student === 'object' && student.billing !== 'postpaid') student.billing = 'prepaid';
      });
    }
    if (Array.isArray(state.records)) {
      state.records.forEach(record => {
        if (record && typeof record === 'object' && record.reason == null) record.reason = '';
      });
    }
    if (Array.isArray(state.occurrences)) {
      state.occurrences.forEach(item => {
        if (item && typeof item === 'object' && typeof item.lessonOwned !== 'boolean') item.lessonOwned = false;
      });
    }
    return state;
  }

  function fail(ok, message) { if (!ok) throw new Error(message); }

  function reconcile(state) {
    const lessons = new Map();
    state.records.forEach(record => {
      if (record && record.type === 'lesson') lessons.set(record.id, record);
    });
    state.occurrences.forEach(item => {
      if (!item || !item.lessonId) return;
      const lesson = lessons.get(item.lessonId);
      if (!lesson || lesson.sid !== item.sid) {
        const taught = item.status === 'taught';
        item.lessonId = '';
        item.lessonOwned = false;
        item.consumed = false;
        if (taught) item.status = 'planned';
        else if (item.status === 'leave_same_day') item.makeupNeeded = true;
      }
    });
  }

  function validate(state) {
    normalize(state);
    fail(state && Array.isArray(state.students) && Array.isArray(state.records) &&
      state.settings && typeof state.settings === 'object', '文件缺少学生、记录或设置。');
    if (Array.isArray(state.records) && Array.isArray(state.occurrences)) reconcile(state);
    const studentIds = new Set();
    state.students.forEach((student, index) => {
      fail(student && isId(student.id) && !studentIds.has(student.id) && isText(student.name, 200) && student.name.trim() &&
        isText(student.subject, 200) && validNumber(student.price) && validNumber(student.initial) &&
        (student.billing === 'prepaid' || student.billing === 'postpaid') &&
        isText(student.contact) && isText(student.note) && typeof student.archived === 'boolean',
        '第 ' + (index + 1) + ' 位学生的资料格式有误或编号重复。');
      studentIds.add(student.id);
    });
    const recordIds = new Set();
    state.records.forEach((record, index) => {
      const message = '第 ' + (index + 1) + ' 条记录的学生、日期、数值或编号有误。';
      fail(record && isId(record.id) && !recordIds.has(record.id) && studentIds.has(record.sid) &&
        !!parseDate(record.date) && validNumber(record.units) && validNumber(record.gift) &&
        validNumber(record.amount) && isText(record.note), message);
      fail(record.reason === '' || record.reason === 'class' || record.reason === 'leave', message);
      if (record.type === 'lesson') {
        fail(record.units > 0 && record.amount === 0 && record.gift === 0, message);
      } else if (record.type === 'payment') {
        fail(record.reason === '' && (record.units > 0 || record.gift > 0 || record.amount > 0), message);
      } else fail(false, message);
      recordIds.add(record.id);
    });
    const { threshold, theme, backup, sameDayConsumes, minutesPerUnit } = state.settings;
    fail(validNumber(threshold) && (theme === 'light' || theme === 'dark') &&
      isText(backup, 64) && (!backup || Number.isFinite(Date.parse(backup))) &&
      typeof sameDayConsumes === 'boolean' &&
      Number.isInteger(minutesPerUnit) && minutesPerUnit >= 15 && minutesPerUnit <= 180,
      '提醒阈值、外观、备份日期或请假设置有误。');

    const periodIds = new Set();
    state.periods.forEach((period, index) => {
      const message = '第 ' + (index + 1) + ' 个时段的名称、类型或日期有误。';
      fail(period && isId(period.id) && !periodIds.has(period.id) && isText(period.name, 40) && period.name.trim() &&
        PERIOD_TYPES.includes(period.type) && !!parseDate(period.start) && !!parseDate(period.end) &&
        period.start <= period.end && typeof period.pauseWeekly === 'boolean', message);
      fail(daysInRange(period.start, period.end).length <= 800, message);
      periodIds.add(period.id);
    });

    const scheduleIds = new Set();
    state.schedules.forEach((slot, index) => {
      const message = '第 ' + (index + 1) + ' 条固定课的学生、星期或时间有误。';
      fail(slot && isId(slot.id) && !scheduleIds.has(slot.id) && studentIds.has(slot.sid) &&
        Number.isInteger(slot.weekday) && slot.weekday >= 1 && slot.weekday <= 7 &&
        (slot.time === '' || validTime(slot.time)) && validNumber(slot.units) && slot.units > 0 &&
        typeof slot.active === 'boolean' && isText(slot.note, 1000) &&
        (slot.startDate === '' || !!parseDate(slot.startDate)) &&
        (slot.endDate === '' || !!parseDate(slot.endDate)) &&
        (slot.periodId === '' || periodIds.has(slot.periodId)), message);
      if (slot.startDate && slot.endDate) fail(slot.startDate <= slot.endDate, message);
      scheduleIds.add(slot.id);
    });

    const occurrenceIds = new Set();
    const slotKeys = new Set();
    state.occurrences.forEach((item, index) => {
      const message = '第 ' + (index + 1) + ' 节课次的日期、状态或学生有误。';
      fail(item && isId(item.id) && !occurrenceIds.has(item.id) && studentIds.has(item.sid) &&
        !!parseDate(item.date) && (item.time === '' || validTime(item.time)) && validNumber(item.units) && item.units > 0 &&
        (item.scheduleId === '' || isId(item.scheduleId)) &&
        (item.origin === 'slot' || item.origin === 'extra') &&
        STATUSES.includes(item.status) && typeof item.consumed === 'boolean' &&
        typeof item.makeupNeeded === 'boolean' &&
        (item.lessonId === '' || recordIds.has(item.lessonId)) &&
        (item.makeupOf === '' || isId(item.makeupOf)) &&
        (item.fulfilledBy === '' || isId(item.fulfilledBy)) &&
        (item.rescheduleTo === '' || !!parseDate(item.rescheduleTo)) &&
        (item.rescheduleTime === '' || validTime(item.rescheduleTime)) &&
        (item.movedFrom === '' || isId(item.movedFrom)) &&
        typeof item.lessonOwned === 'boolean' &&
        isText(item.note, 1000), message);
      if (item.origin === 'slot') {
        const key = item.scheduleId + '@' + item.date;
        fail(item.scheduleId !== '' && !slotKeys.has(key), message);
        slotKeys.add(key);
      }
      if (item.status === 'rescheduled') fail(!!parseDate(item.rescheduleTo) && (item.rescheduleTime === '' || validTime(item.rescheduleTime)), message);
      if (item.lessonId) {
        const record = state.records.find(row => row.id === item.lessonId);
        fail(record && record.sid === item.sid && record.type === 'lesson', message);
      }
      occurrenceIds.add(item.id);
    });
    state.occurrences.forEach((item, index) => {
      const message = '第 ' + (index + 1) + ' 节课次关联的补课或改期不存在。';
      if (item.makeupOf) fail(occurrenceIds.has(item.makeupOf), message);
      if (item.fulfilledBy) fail(occurrenceIds.has(item.fulfilledBy), message);
      if (item.movedFrom) fail(occurrenceIds.has(item.movedFrom), message);
    });
    return true;
  }

  function isAgency(student) {
    return !!(student && student.billing === 'postpaid');
  }

  function balance(state, sid) {
    const student = state.students.find(row => row.id === sid);
    if (!student) return 0;
    let hundredths = Math.round(student.initial * 100);
    for (const record of state.records) {
      if (record.sid !== sid) continue;
      hundredths += (record.type === 'lesson' ? -1 : 1) * Math.round(record.units * 100) + Math.round(record.gift * 100);
    }
    return hundredths / 100;
  }

  function pending(state, sid) {
    const student = state.students.find(row => row.id === sid);
    if (!student || student.billing !== 'postpaid') return { units: 0, amount: 0, taught: 0, settled: 0, paidAmount: 0 };
    let taughtH = 0;
    let settledH = 0;
    let paidAmount = 0;
    for (const record of state.records) {
      if (record.sid !== sid) continue;
      if (record.type === 'lesson') {
        taughtH += Math.round(record.units * 100);
      } else if (record.type === 'payment') {
        settledH += Math.round(record.units * 100) + Math.round(record.gift * 100);
        paidAmount = round2(paidAmount + Number(record.amount || 0));
      }
    }
    const units = Math.max(0, taughtH - settledH) / 100;
    const amount = round2(units * (Number(student.price) || 0));
    return { units, amount, taught: taughtH / 100, settled: settledH / 100, paidAmount };
  }

  function agencySummary(state) {
    let units = 0;
    let amount = 0;
    let count = 0;
    state.students.forEach(student => {
      if (student.archived || student.billing !== 'postpaid') return;
      count += 1;
      const p = pending(state, student.id);
      units = round2(units + p.units);
      amount = round2(amount + p.amount);
    });
    return { units, amount, count };
  }

  function coveringPeriods(state, date) {
    return state.periods.filter(period => period.start <= date && date <= period.end);
  }

  function weeklyPaused(state, date) {
    return coveringPeriods(state, date).some(period => period.pauseWeekly);
  }

  function pauseInfo(state, date) {
    const periods = coveringPeriods(state, date);
    return { periods, pausing: periods.filter(period => period.pauseWeekly) };
  }

  function scheduleApplies(state, slot, date) {
    if (!slot.active || slot.weekday !== weekday(date)) return false;
    if (slot.startDate && date < slot.startDate) return false;
    if (slot.endDate && date > slot.endDate) return false;
    const student = state.students.find(row => row.id === slot.sid);
    if (!student || student.archived) return false;
    if (slot.periodId) {
      const period = state.periods.find(row => row.id === slot.periodId);
      return !!(period && date >= period.start && date <= period.end);
    }
    return !weeklyPaused(state, date);
  }

  function present(state, source, virtual) {
    const student = state.students.find(row => row.id === source.sid) || { name: '未知学生', subject: '', archived: false, price: 0, billing: 'prepaid' };
    const status = source.status || 'planned';
    const lesson = source.lessonId ? state.records.find(row => row.id === source.lessonId) : null;
    const billing = student.billing === 'postpaid' ? 'postpaid' : 'prepaid';
    return {
      occurrenceId: virtual ? '' : source.id,
      virtual: !!virtual,
      sid: source.sid,
      studentName: student.name,
      subject: student.subject || '',
      billing,
      archived: !!student.archived,
      price: Number(student.price) || 0,
      balance: balance(state, source.sid),
      pending: billing === 'postpaid' ? pending(state, source.sid) : null,
      date: source.date,
      time: source.time,
      units: source.units,
      scheduleId: source.scheduleId || '',
      origin: source.origin || (virtual ? 'slot' : 'extra'),
      status: status,
      consumed: !!source.consumed,
      lessonId: source.lessonId || '',
      makeupNeeded: !!source.makeupNeeded,
      makeupOf: source.makeupOf || '',
      fulfilledBy: source.fulfilledBy || '',
      rescheduleTo: source.rescheduleTo || '',
      rescheduleTime: source.rescheduleTime || '',
      movedFrom: source.movedFrom || '',
      note: source.note || '',
      charged: lesson ? lesson.units : null,
      lessonNote: lesson && lesson.note ? lesson.note : '',
      active: status !== 'rescheduled',
      conflict: false
    };
  }

  function itemKey(item) {
    if (item.occurrenceId) return 'o:' + item.occurrenceId;
    if (item.scheduleId) return 's:' + item.scheduleId + '@' + item.date;
    return 'x:' + item.sid + '@' + item.date + '@' + item.time;
  }

  function generateDay(state, date) {
    normalize(state);
    const items = [];
    state.schedules.forEach(slot => {
      if (!scheduleApplies(state, slot, date)) return;
      const exception = state.occurrences.find(row => row.origin === 'slot' && row.scheduleId === slot.id && row.date === date);
      if (exception) items.push(present(state, exception, false));
      else items.push(present(state, {
        sid: slot.sid, date, time: slot.time, units: slot.units, scheduleId: slot.id,
        origin: 'slot', status: 'planned', note: slot.note || ''
      }, true));
    });
    state.occurrences.forEach(row => {
      if (row.origin !== 'extra' || row.date !== date) return;
      const student = state.students.find(studentRow => studentRow.id === row.sid);
      if (!student || student.archived) return;
      items.push(present(state, row, false));
    });
    items.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.studentName.localeCompare(b.studentName, 'zh'));
    const minutesPerUnit = state.settings.minutesPerUnit || 60;
    const live = items.filter(item => (item.status === 'planned' || item.status === 'taught') && item.time);
    for (let i = 0; i < live.length; i += 1) {
      for (let j = i + 1; j < live.length; j += 1) {
        const a = live[i];
        const b = live[j];
        if (rangesOverlap(timeToMinutes(a.time), a.units * minutesPerUnit, timeToMinutes(b.time), b.units * minutesPerUnit)) {
          a.conflict = true;
          b.conflict = true;
        }
      }
    }
    return items;
  }

  function summarizeDay(state, date) {
    const items = generateDay(state, date).filter(item => item.status !== 'rescheduled');
    return {
      date,
      count: items.length,
      planned: items.filter(item => item.status === 'planned').length,
      taught: items.filter(item => item.status === 'taught').length,
      leave: items.filter(item => item.status === 'leave_advance' || item.status === 'leave_same_day').length,
      stop: items.filter(item => item.status === 'teacher_cancel' || item.status === 'holiday').length,
      conflict: items.some(item => item.conflict)
    };
  }

  function hasEnded(item, minutesPerUnit, now) {
    if (!item.time) return false;
    const date = parseDate(item.date);
    const end = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
    end.setMinutes(timeToMinutes(item.time) + Number(item.units) * Number(minutesPerUnit));
    return now.getTime() >= end.getTime();
  }

  function describeStatus(item, todayStr, now, minutesPerUnit) {
    if (item.status === 'taught') return { tone: 'taught', label: '已上' };
    if (item.status === 'leave_advance') return { tone: 'leave', label: '提前请假' };
    if (item.status === 'leave_same_day') return { tone: 'leave', label: item.consumed ? '当日请假·已扣' : '当日请假' };
    if (item.status === 'teacher_cancel') return { tone: 'stop', label: '老师取消' };
    if (item.status === 'holiday') return { tone: 'stop', label: '假期停课' };
    if (item.status === 'rescheduled') return { tone: 'stop', label: '已改至 ' + item.rescheduleTo.slice(5) + (item.rescheduleTime ? ' ' + item.rescheduleTime : '') };
    const overdue = item.date < todayStr || (item.date === todayStr && hasEnded(item, minutesPerUnit, now));
    if (item.makeupOf) return { tone: 'come', label: overdue ? '补课·待登记' : '补课' };
    if (item.movedFrom) return { tone: 'come', label: overdue ? '改期·待登记' : '改期' };
    if (overdue) return { tone: 'come', label: '待登记' };
    return { tone: 'come', label: '将到' };
  }

  function unmarked(state, todayStr, lookback) {
    const span = lookback || 45;
    const start = addDays(todayStr, -(span - 1));
    const end = addDays(todayStr, -1);
    const items = [];
    daysInRange(start, end).forEach(date => {
      generateDay(state, date).forEach(item => {
        if (item.status === 'planned' && item.active) items.push(item);
      });
    });
    return items;
  }

  function makeupQueue(state) {
    return state.occurrences
      .filter(item => item.makeupNeeded && !item.fulfilledBy)
      .map(item => present(state, item, false))
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  }

  function unlinkedLessons(state, sid, date) {
    const linked = new Set(state.occurrences.map(item => item.lessonId).filter(Boolean));
    return state.records.filter(record => record.type === 'lesson' && record.reason !== 'leave' &&
      record.sid === sid && record.date === date && !linked.has(record.id));
  }

  function leavePlan(state, classDate, todayStr) {
    if (classDate > todayStr) {
      return { status: 'leave_advance', consume: false, makeupNeeded: true };
    }
    const consume = state.settings.sameDayConsumes !== false;
    return { status: 'leave_same_day', consume, makeupNeeded: !consume };
  }

  function stats(state, from, to) {
    let planned = 0;
    let leaveCount = 0;
    let cancelCount = 0;
    let holidayCount = 0;
    daysInRange(from, to).forEach(date => {
      generateDay(state, date).forEach(item => {
        if (item.status === 'rescheduled') return;
        planned = round2(planned + Number(item.units));
        if (item.status === 'leave_advance' || item.status === 'leave_same_day') leaveCount += 1;
        if (item.status === 'teacher_cancel') cancelCount += 1;
        if (item.status === 'holiday') holidayCount += 1;
      });
    });
    let taught = 0;
    let leaveUnits = 0;
    let income = 0;
    let lessonCount = 0;
    const active = new Set();
    const payments = [];
    state.records.forEach(record => {
      if (record.date < from || record.date > to) return;
      if (record.type === 'lesson' && record.reason === 'leave') leaveUnits = round2(leaveUnits + record.units);
      else if (record.type === 'lesson') {
        taught = round2(taught + record.units);
        lessonCount += 1;
        active.add(record.sid);
      } else if (record.type === 'payment') {
        income = round2(income + record.amount);
        payments.push(record);
      }
    });
    return { from, to, planned, taught, leaveCount, leaveUnits, cancelCount, holidayCount, income, lessonCount, active: active.size, payments };
  }

  function findItem(state, item) {
    const fresh = generateDay(state, item.date).find(row => itemKey(row) === itemKey(item));
    if (!fresh || fresh.status !== item.status || fresh.time !== item.time || Number(fresh.units) !== Number(item.units)) {
      throw new Error('这节课已在其他页面变更，请重新打开。');
    }
    return fresh;
  }

  function occurrence(partial) {
    return Object.assign({
      id: '', sid: '', date: '', time: '', units: 1, scheduleId: '', origin: 'extra', status: 'planned',
      consumed: false, lessonId: '', makeupNeeded: false, makeupOf: '', fulfilledBy: '',
      rescheduleTo: '', rescheduleTime: '', movedFrom: '', lessonOwned: false, note: ''
    }, partial);
  }

  function beginUndo(state, ids) {
    return {
      recordIds: [],
      snapshots: ids.filter(Boolean).map(id => {
        const current = state.occurrences.find(row => row.id === id);
        return { id, json: current ? JSON.parse(JSON.stringify(current)) : null };
      })
    };
  }

  function revert(state, undo) {
    if (!undo) return;
    if (undo.recordIds && undo.recordIds.length) {
      const drop = new Set(undo.recordIds);
      state.records = state.records.filter(record => !drop.has(record.id));
    }
    (undo.snapshots || []).forEach(snap => {
      if (snap.json == null) state.occurrences = state.occurrences.filter(row => row.id !== snap.id);
    });
    (undo.snapshots || []).forEach(snap => {
      if (snap.json == null) return;
      const copy = JSON.parse(JSON.stringify(snap.json));
      const index = state.occurrences.findIndex(row => row.id === snap.id);
      if (index >= 0) state.occurrences[index] = copy;
      else state.occurrences.push(copy);
    });
  }

  function materialize(state, item, id) {
    if (item.occurrenceId) {
      const existing = state.occurrences.find(row => row.id === item.occurrenceId);
      if (!existing) throw new Error('这节课已在其他页面变更，请重新打开。');
      return existing;
    }
    const created = occurrence({
      id, sid: item.sid, date: item.date, time: item.time, units: round2(item.units),
      scheduleId: item.scheduleId || '', origin: item.origin === 'extra' ? 'extra' : 'slot',
      makeupOf: item.makeupOf || '', movedFrom: item.movedFrom || '', note: item.note || ''
    });
    state.occurrences.push(created);
    return created;
  }

  function blocked(item) {
    return ['taught', 'rescheduled', 'leave_advance', 'leave_same_day', 'teacher_cancel', 'holiday'].includes(item.status);
  }

  function markTaught(state, item, ids) {
    if (item.status === 'rescheduled') throw new Error('这节课已改期，请到新的日期登记。');
    if (item.status === 'taught') throw new Error('这节课已经记过了。');
    if (item.status !== 'planned') throw new Error('请先撤销当前状态，再记已上。');
    findItem(state, item);
    const id = item.occurrenceId || ids.occurrenceId;
    const undo = beginUndo(state, [id]);
    const row = materialize(state, item, id);
    if (ids.linkRecordId) {
      const lesson = state.records.find(record => record.id === ids.linkRecordId && record.sid === item.sid &&
        record.type === 'lesson' && record.reason !== 'leave');
      if (!lesson) throw new Error('找不到可关联的消课记录。');
      if (state.occurrences.some(other => other.lessonId === lesson.id && other.id !== row.id)) {
        throw new Error('这条消课已经关联了别的课。');
      }
      row.lessonId = lesson.id;
    } else {
      const record = {
        id: ids.recordId, sid: item.sid, type: 'lesson', date: item.date, units: round2(item.units),
        gift: 0, amount: 0, note: ids.note || '', reason: 'class'
      };
      state.records.push(record);
      undo.recordIds.push(record.id);
      row.lessonId = record.id;
    }
    row.status = 'taught';
    row.consumed = true;
    row.makeupNeeded = false;
    row.lessonOwned = !ids.linkRecordId;
    return { undo };
  }

  function markLeave(state, item, ids) {
    if (blocked(item)) throw new Error('这节课当前状态不能直接改记请假。');
    findItem(state, item);
    const plan = leavePlan(state, item.date, ids.today);
    const id = item.occurrenceId || ids.occurrenceId;
    const undo = beginUndo(state, [id]);
    const row = materialize(state, item, id);
    row.status = plan.status;
    row.makeupNeeded = plan.makeupNeeded;
    row.note = ids.note || '';
    if (plan.consume) {
      const record = {
        id: ids.recordId, sid: item.sid, type: 'lesson', date: item.date, units: round2(item.units),
        gift: 0, amount: 0, note: ids.note || '当日请假（扣课时）', reason: 'leave'
      };
      state.records.push(record);
      undo.recordIds.push(record.id);
      row.lessonId = record.id;
      row.consumed = true;
      row.lessonOwned = true;
    } else {
      row.lessonId = '';
      row.consumed = false;
      row.lessonOwned = false;
    }
    return { undo, plan };
  }

  function markStop(state, item, ids) {
    if (ids.kind !== 'teacher_cancel' && ids.kind !== 'holiday') throw new Error('无法识别的停课方式。');
    if (item.consumed || item.status === 'taught') throw new Error('这节课已经扣过课时，请先撤销再改状态。');
    if (item.status === 'rescheduled') throw new Error('这节课已改期。');
    if (item.status !== 'planned') throw new Error('请先撤销当前状态，再改记停课。');
    findItem(state, item);
    const id = item.occurrenceId || ids.occurrenceId;
    const undo = beginUndo(state, [id]);
    const row = materialize(state, item, id);
    row.status = ids.kind;
    row.consumed = false;
    row.lessonId = '';
    row.makeupNeeded = ids.kind === 'teacher_cancel';
    row.note = ids.note || '';
    return { undo };
  }

  function reschedule(state, item, ids) {
    const timeOk = ids.toTime === '' ? item.billing === 'postpaid' : validTime(ids.toTime);
    if (!parseDate(ids.toDate) || !timeOk) throw new Error('请选择新的日期和时间。');
    if (item.consumed || item.status === 'taught') throw new Error('已扣课时的课不能直接改期，请先撤销。');
    if (item.status === 'rescheduled') throw new Error('这节课已经改过期了。');
    if (item.status !== 'planned') throw new Error('请先撤销当前状态，再改期。');
    if (item.date === ids.toDate && item.time === ids.toTime) throw new Error('新的时间与原来相同。');
    findItem(state, item);
    if (item.origin === 'extra' && item.occurrenceId) {
      const undo = beginUndo(state, [item.occurrenceId]);
      const row = state.occurrences.find(entry => entry.id === item.occurrenceId);
      row.date = ids.toDate;
      row.time = ids.toTime;
      row.status = 'planned';
      return { undo };
    }
    const slotId = item.occurrenceId || ids.occurrenceId;
    const undo = beginUndo(state, [slotId, ids.extraId]);
    const row = materialize(state, item, slotId);
    row.status = 'rescheduled';
    row.rescheduleTo = ids.toDate;
    row.rescheduleTime = ids.toTime;
    row.consumed = false;
    row.makeupNeeded = false;
    row.lessonId = '';
    state.occurrences.push(occurrence({
      id: ids.extraId, sid: item.sid, date: ids.toDate, time: ids.toTime, units: round2(item.units),
      origin: 'extra', status: 'planned', movedFrom: row.id
    }));
    return { undo };
  }

  function cancelReschedule(state, item) {
    if (item.status !== 'rescheduled' || !item.occurrenceId) throw new Error('这节课没有待撤销的改期。');
    const extra = state.occurrences.find(row => row.origin === 'extra' && row.movedFrom === item.occurrenceId);
    if (extra && (extra.consumed || extra.status === 'taught')) throw new Error('改去的那节课已经上过，不能撤销。');
    const undo = beginUndo(state, [item.occurrenceId, extra ? extra.id : '']);
    state.occurrences = state.occurrences.filter(row => row.id !== item.occurrenceId && (!extra || row.id !== extra.id));
    return { undo };
  }

  function scheduleMakeup(state, leaveId, ids) {
    const leave = state.occurrences.find(row => row.id === leaveId);
    if (!leave || !leave.makeupNeeded || leave.fulfilledBy) throw new Error('这条待补已经安排过了。');
    if (!parseDate(ids.date) || !validTime(ids.time)) throw new Error('请选择补课的日期和时间。');
    const units = round2(ids.units || leave.units);
    if (!(units > 0)) throw new Error('补课课时要大于 0。');
    const undo = beginUndo(state, [leaveId, ids.extraId]);
    state.occurrences.push(occurrence({
      id: ids.extraId, sid: leave.sid, date: ids.date, time: ids.time, units,
      origin: 'extra', status: 'planned', makeupOf: leave.id, note: '补课'
    }));
    leave.fulfilledBy = ids.extraId;
    return { undo };
  }

  function removeExtra(state, occurrenceId) {
    const extra = state.occurrences.find(row => row.id === occurrenceId);
    if (!extra) throw new Error('找不到这节课。');
    if (extra.origin !== 'extra') throw new Error('每周固定课请到固定课里修改。');
    if (extra.consumed || extra.status === 'taught') throw new Error('已上的课请先撤销消课。');
    const undo = beginUndo(state, [occurrenceId, extra.makeupOf || '', extra.movedFrom || '']);
    if (extra.makeupOf) {
      const leave = state.occurrences.find(row => row.id === extra.makeupOf);
      if (leave && leave.fulfilledBy === extra.id) leave.fulfilledBy = '';
    }
    if (extra.movedFrom) {
      state.occurrences = state.occurrences.filter(row => row.id !== extra.id && row.id !== extra.movedFrom);
    } else {
      state.occurrences = state.occurrences.filter(row => row.id !== extra.id);
    }
    return { undo };
  }

  function clearMark(state, item) {
    if (!item.occurrenceId) throw new Error('这节课还没有登记。');
    const row = state.occurrences.find(entry => entry.id === item.occurrenceId);
    if (!row) throw new Error('这节课已变更，请重新打开。');
    if (row.status !== 'taught' && row.status !== 'leave_advance' && row.status !== 'leave_same_day' &&
      row.status !== 'teacher_cancel' && row.status !== 'holiday') {
      throw new Error('这节课没有可撤销的登记。');
    }
    const undo = beginUndo(state, [row.id]);
    if (row.lessonId && row.lessonOwned) undo.recordIds.push(row.lessonId);
    if (row.origin === 'slot') state.occurrences = state.occurrences.filter(entry => entry.id !== row.id);
    else {
      row.status = 'planned';
      row.consumed = false;
      row.lessonId = '';
      row.lessonOwned = false;
      row.makeupNeeded = false;
    }
    return { undo };
  }

  function setUnits(state, item, units, occurrenceId) {
    const next = round2(units);
    if (!(next > 0) || !validNumber(next)) throw new Error('课时要大于 0，最多两位小数。');
    if (item.consumed || item.status === 'taught') throw new Error('已扣课时的课不能改课时，请先撤销。');
    if (item.status !== 'planned') throw new Error('当前状态不能改课时。');
    findItem(state, item);
    const id = item.occurrenceId || occurrenceId;
    const undo = beginUndo(state, [id]);
    materialize(state, item, id).units = next;
    return { undo };
  }

  function copyWeek(state, sourceMonday, targetMonday, makeId) {
    if (weekday(sourceMonday) !== 1 || weekday(targetMonday) !== 1) throw new Error('请从周一开始复制。');
    const created = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const from = addDays(sourceMonday, offset);
      const to = addDays(targetMonday, offset);
      generateDay(state, from).forEach(item => {
        if (!item.active || (item.status !== 'planned' && item.status !== 'taught')) return;
        const exists = state.occurrences.some(row => row.origin === 'extra' && row.sid === item.sid &&
          row.date === to && row.time === item.time && row.status !== 'rescheduled');
        if (exists) return;
        if (created.length >= 40) throw new Error('一次最多复制 40 节课。');
        const id = makeId();
        state.occurrences.push(occurrence({
          id, sid: item.sid, date: to, time: item.time, units: round2(item.units),
          origin: 'extra', status: 'planned', note: '由某一周复制'
        }));
        created.push(id);
      });
    }
    return { undo: { recordIds: [], snapshots: created.map(id => ({ id, json: null })) }, count: created.length };
  }

  function buildDemo(now) {
    const state = fresh();
    const todayStr = dateKey(now);
    const profiles = [
      ['林小满', '民谣吉他', 160, 8],
      ['陈知夏', '钢琴', 200, 2],
      ['周予安', '素描', 130, 5],
      ['许亦辰', '古典吉他', 180, 0],
      ['宋嘉禾', '钢琴', 180, 6],
      ['余星野', '街舞', 150, 4]
    ];
    profiles.forEach(([name, subject, price, target], index) => {
      const sid = 'demo-s' + index;
      const lessons = index % 2 === 0 ? [0, 4 + index, 10 + index] : [index, 8 + index];
      const units = index === 0 ? 1.5 : 1;
      const extraLeave = index === 1 ? 1 : 0;
      const spent = lessons.length * units + extraLeave;
      const purchased = index === 0 ? 10 : index === 4 ? 8 : 0;
      const gift = index === 0 ? 1 : 0;
      state.students.push({
        id: sid, name, subject, price, initial: round2(target + spent - purchased - gift),
        billing: 'prepaid', contact: '', note: '', archived: false
      });
      lessons.forEach((ago, n) => {
        state.records.push({
          id: sid + '-l' + n, sid, type: 'lesson', date: addDays(todayStr, -ago), units, gift: 0, amount: 0,
          note: index === 0 && n === 0 ? '和弦转换与扫弦练习' : '', reason: index === 0 && n === 0 ? 'class' : ''
        });
      });
      if (extraLeave) {
        state.records.push({
          id: sid + '-leave', sid, type: 'lesson', date: todayStr, units: 1, gift: 0, amount: 0,
          note: '当日请假（扣课时）', reason: 'leave'
        });
      }
      if (purchased) {
        state.records.push({
          id: sid + '-p', sid, type: 'payment', date: addDays(todayStr, -(index === 0 ? 6 : 2)),
          units: purchased, gift, amount: round2(price * purchased),
          note: gift ? '续课赠送 1 课时' : '续课', reason: ''
        });
      }
    });
    state.students.push({
      id: 'demo-a0', name: '星海琴行', subject: '机构吉他/尤克里里', price: 80, initial: 0,
      billing: 'postpaid', contact: '', note: '每月 10 号结上月课时费', archived: false
    });
    state.records.push(
      { id: 'demo-a0-l0', sid: 'demo-a0', type: 'lesson', date: addDays(todayStr, -7), units: 4, gift: 0, amount: 0, note: '周六下午串课', reason: 'class' },
      { id: 'demo-a0-l1', sid: 'demo-a0', type: 'lesson', date: addDays(todayStr, -3), units: 6, gift: 0, amount: 0, note: '周日全天班', reason: 'class' }
    );
    const todayWeekday = weekday(todayStr);
    const day = offset => ((todayWeekday - 1 + offset) % 7 + 7) % 7 + 1;
    const weekStart = mondayOf(todayStr);
    [
      ['demo-sch-0', 'demo-s0', day(0), '10:00', 1.5],
      ['demo-sch-1', 'demo-s1', day(0), '14:00', 1],
      ['demo-sch-5', 'demo-s5', day(0), '16:30', 1],
      ['demo-sch-4', 'demo-s4', day(-1), '09:30', 1],
      ['demo-sch-2', 'demo-s2', day(1), '16:00', 1],
      ['demo-sch-3', 'demo-s3', day(2), '19:00', 1],
      ['demo-sch-0b', 'demo-s0', day(3), '19:30', 1],
      ['demo-sch-a0', 'demo-a0', day(0), '', 4]
    ].forEach(([id, sid, weekDay, time, units]) => {
      state.schedules.push({
        id, sid, weekday: weekDay, time, units, startDate: weekStart, endDate: '', periodId: '', active: true, note: ''
      });
    });
    state.occurrences.push(
      occurrence({
        id: 'demo-occ-taught', sid: 'demo-s0', date: todayStr, time: '10:00', units: 1.5,
        scheduleId: 'demo-sch-0', origin: 'slot', status: 'taught', consumed: true, lessonOwned: true, lessonId: 'demo-s0-l0'
      }),
      occurrence({
        id: 'demo-occ-leave', sid: 'demo-s1', date: todayStr, time: '14:00', units: 1,
        scheduleId: 'demo-sch-1', origin: 'slot', status: 'leave_same_day', consumed: true, lessonOwned: true,
        lessonId: 'demo-s1-leave', note: '当天临时有事'
      }),
      occurrence({
        id: 'demo-occ-pending', sid: 'demo-s2', date: addDays(todayStr, -5), time: '16:00', units: 1,
        origin: 'extra', status: 'leave_advance', makeupNeeded: true, note: '提前请假，等补课'
      }),
      occurrence({
        id: 'demo-summer-1', sid: 'demo-s0', date: addDays(todayStr, -90), time: '10:00', units: 1.5,
        origin: 'extra', status: 'planned', note: '暑假加课'
      }),
      occurrence({
        id: 'demo-summer-2', sid: 'demo-s3', date: addDays(todayStr, -88), time: '15:00', units: 1,
        origin: 'extra', status: 'planned', note: '暑假加课'
      }),
      occurrence({
        id: 'demo-winter-1', sid: 'demo-s5', date: addDays(todayStr, 95), time: '11:00', units: 1,
        origin: 'extra', status: 'planned', note: '寒假加课'
      })
    );
    const year = todayStr.slice(0, 4);
    state.periods.push(
      { id: 'demo-term', name: year + ' 学季', type: 'semester', start: addDays(todayStr, -50), end: addDays(todayStr, 80), pauseWeekly: false },
      { id: 'demo-winter', name: year + ' 寒假', type: 'winter', start: addDays(todayStr, 90), end: addDays(todayStr, 120), pauseWeekly: true },
      { id: 'demo-summer', name: year + ' 暑假', type: 'summer', start: addDays(todayStr, -100), end: addDays(todayStr, -60), pauseWeekly: true }
    );
    return state;
  }

  return {
    WEEKDAY_NAMES, fresh, normalize, validate, isAgency, balance, pending, agencySummary, round2, uid, dateKey, parseDate, addDays,
    weekday, weekdayName, mondayOf, monthBounds, daysInRange, monthGrid, validTime, timeToMinutes,
    endLabel, generateDay, summarizeDay, hasEnded, describeStatus, unmarked, makeupQueue,
    unlinkedLessons, leavePlan, stats, pauseInfo, itemKey, markTaught, markLeave, markStop,
    reschedule, cancelReschedule, scheduleMakeup, removeExtra, clearMark, setUnits, copyWeek, revert, buildDemo
  };
});
