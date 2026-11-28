/* 简课时 · 本地账本。每次修改在同一 IndexedDB 读写事务内完成。 */
(() => {
  'use strict';
  const KEY = 'current';
  const TABLE = 'ledger';
  let database, snapshot, channel;
  const fresh = () => ({
    students: [], records: [], settings: { threshold: 2, backup: '', theme: 'light' }
  });

  function dateKey(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')].join('-');
  }

  function demoState() {
    const state = fresh();
    const today = new Date();
    const profiles = [
      ['林小满','民谣吉他',160,8], ['陈知夏','钢琴',200,2],
      ['周予安','素描',130,5], ['许亦辰','古典吉他',180,0],
      ['宋嘉禾','钢琴',180,6], ['余星野','街舞',150,4]
    ];
    profiles.forEach(([name,subject,price,target],i) => {
      const sid = 'demo-s' + i;
      const lessons = i % 2 === 0 ? [0, 4 + i, 10 + i] : [i, 8 + i];
      const units = i === 0 ? 1.5 : 1;
      const spent = lessons.length * units;
      const purchased = i === 0 ? 10 : i === 4 ? 8 : 0;
      const gift = i === 0 ? 1 : 0;
      state.students.push({id:sid, name, subject, price, initial: target + spent - purchased - gift,
        contact:'', note:'', archived:false});
      lessons.forEach((ago, n) => {
        const date = new Date(today);
        date.setDate(date.getDate() - ago);
        state.records.push({id:sid + '-l' + n,sid,type:'lesson',date:dateKey(date),units,gift:0,
          amount:0,note:i === 0 && n === 0 ? '和弦转换与扫弦练习' : ''});
      });
      if (purchased) {
        const paid = new Date(today);
        paid.setDate(Math.max(1, today.getDate() - (i === 0 ? 6 : 2)));
        state.records.push({id:sid+'-p',sid,type:'payment',date:dateKey(paid),units:purchased,
          gift,amount:price*purchased,note:gift ? '续课赠送 1 课时' : '续课'});
      }
    });
    return state;
  }

  const validNumber = (value, maximum=1e9) => Number.isFinite(value) && value >= 0 &&
    value <= maximum && Math.abs(value * 100 - Math.round(value * 100)) < 0.0001;
  const string = (v, max=10000) => typeof v === 'string' && v.length <= max;
  const id = v => string(v,128) && /^[A-Za-z0-9_-]+$/.test(v);
  function validDate(v) {
    if (!string(v,10) || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(v+'T12:00:00');
    return !Number.isNaN(+d) && dateKey(d) === v;
  }
  function requireValid(ok, message) { if (!ok) throw new Error(message); }
  function validate(state) {
    requireValid(state && Array.isArray(state.students) && Array.isArray(state.records) &&
      state.settings && typeof state.settings === 'object', '文件缺少学生、记录或设置。');
    const ids = new Set(), rids = new Set();
    state.students.forEach((s,i) => {
      requireValid(s && id(s.id) && !ids.has(s.id) && string(s.name,200) && s.name.trim() &&
        string(s.subject,200) && validNumber(s.price) && validNumber(s.initial) &&
        string(s.contact) && string(s.note) && typeof s.archived === 'boolean',
        '第 '+(i+1)+' 位学生的资料格式有误或编号重复。');
      ids.add(s.id);
    });
    state.records.forEach((r,i) => {
      const msg = '第 '+(i+1)+' 条记录的学生、日期、数值或编号有误。';
      requireValid(r && id(r.id) && !rids.has(r.id) && ids.has(r.sid) &&
        validDate(r.date) && validNumber(r.units) && validNumber(r.gift) &&
        validNumber(r.amount) && string(r.note),msg);
      requireValid(r.type === 'lesson' ? r.units > 0 && r.amount === 0 && r.gift === 0 :
        r.type === 'payment' && (r.units > 0 || r.gift > 0 || r.amount > 0),msg);
      rids.add(r.id);
    });
    const {threshold,theme,backup} = state.settings;
    requireValid(validNumber(threshold) && ['light','dark'].includes(theme) &&
      string(backup,64) && (!backup || Number.isFinite(Date.parse(backup))), '提醒阈值、外观或备份日期有误。');
    return true;
  }

  function balance(state,sid) {
    const student = state.students.find(s => s.id === sid);
    if (!student) return 0;
    let hundredths = Math.round(student.initial*100);
    for (const r of state.records) {
      if (r.sid !== sid) continue;
      hundredths += (r.type === 'lesson' ? -1 : 1)*Math.round(r.units*100) + Math.round(r.gift*100);
    }
    return hundredths/100;
  }

  // An async gap between reading and writing would allow the transaction to close.
  function transaction(mode, handler) {
    return new Promise((resolve,reject) => {
      const tx = database.transaction(TABLE,mode);
      const store = tx.objectStore(TABLE);
      const read = store.get(KEY);
      let next, failure;
      read.onsuccess = () => {
        try { next = handler(read.result,store); }
        catch(error) { failure=error; tx.abort(); }
      };
      tx.onabort = () => reject(failure || tx.error || new Error('本地保存未完成，请检查浏览器存储空间。'));
      tx.oncomplete = () => {snapshot=next; resolve(next);};
    });
  }
  async function init(demo=false) {
    const name = 'jiankeshi-v1-' + (demo ? 'demo' : 'official');
    database = await new Promise((resolve,reject) => {
      const req=indexedDB.open(name,1);
      req.onupgradeneeded=()=>req.result.createObjectStore(TABLE);
      req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(new Error('请关闭其他简课时页面后重试。'));
      req.onsuccess=()=>resolve(req.result);
    });
    database.onversionchange=()=>database.close();
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(name);
      channel.onmessage = async () => {
        await transaction('readonly', state => state);
        window.dispatchEvent(new Event('ledgerchange'));
      };
    }
    return transaction('readwrite',(stored,store)=>{
      if(stored) return stored;
      const state = demo ? demoState() : fresh();
      validate(state);
      store.put(state,KEY);
      return state;
    });
  }
  async function change(fn) {
    const next = await transaction('readwrite',(state,store)=>{
      const result = fn(state);
      requireValid(!result || typeof result.then !== 'function','保存回调不能包含异步操作。');
      validate(state);
      store.put(state,KEY);
      return state;
    });
    channel?.postMessage('refresh');
    return next;
  }
  function restore(state, expected) {
    validate(state);
    return change(target=>{
      requireValid(expected === undefined || JSON.stringify(target) === expected,
        '当前账本已在其他页面更新，请重新选择备份并确认。');
      target.students=state.students; target.records=state.records; target.settings=state.settings;
    });
  }
  window.Store=Object.freeze({init,get:()=>snapshot,change,restore,validate,balance});
})();
