/* 简课时 · 本地账本。每次修改在同一 IndexedDB 读写事务内完成。 */
(() => {
  'use strict';
  const KEY = 'current';
  const TABLE = 'ledger';
  let database, snapshot, channel;

  function transaction(mode, handler) {
    return new Promise((resolve, reject) => {
      const tx = database.transaction(TABLE, mode);
      const store = tx.objectStore(TABLE);
      const read = store.get(KEY);
      let next, failure;
      read.onsuccess = () => {
        try { next = handler(read.result, store); }
        catch (error) { failure = error; tx.abort(); }
      };
      tx.onabort = () => reject(failure || tx.error || new Error('本地保存未完成，请检查浏览器存储空间。'));
      tx.oncomplete = () => { snapshot = next; resolve(next); };
    });
  }

  async function init(demo) {
    const name = 'jiankeshi-v1-' + (demo ? 'demo' : 'official');
    database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(TABLE);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('请关闭其他简课时页面后重试。'));
      request.onsuccess = () => resolve(request.result);
    });
    database.onversionchange = () => database.close();
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(name);
      channel.onmessage = async () => {
        await transaction('readonly', state => state);
        window.dispatchEvent(new Event('ledgerchange'));
      };
    }
    return transaction('readwrite', (stored, store) => {
      if (stored) {
        const before = JSON.stringify(stored);
        Engine.normalize(stored);
        Engine.validate(stored);
        if (JSON.stringify(stored) !== before) store.put(stored, KEY);
        return stored;
      }
      const state = demo ? Engine.buildDemo(new Date()) : Engine.fresh();
      Engine.validate(state);
      store.put(state, KEY);
      return state;
    });
  }

  async function change(fn) {
    const next = await transaction('readwrite', (state, store) => {
      const result = fn(state);
      if (result && typeof result.then === 'function') throw new Error('保存回调不能包含异步操作。');
      Engine.validate(state);
      store.put(state, KEY);
      return state;
    });
    if (channel) channel.postMessage('refresh');
    window.dispatchEvent(new Event('localledgerwrite'));
    return next;
  }

  function restore(state, expected) {
    Engine.validate(state);
    return change(target => {
      if (expected !== undefined && JSON.stringify(target) !== expected) {
        throw new Error('当前账本已在其他页面更新，请重新选择备份并确认。');
      }
      target.students = state.students;
      target.records = state.records;
      target.settings = state.settings;
      target.schedules = state.schedules;
      target.occurrences = state.occurrences;
      target.periods = state.periods;
    });
  }

  window.Store = Object.freeze({
    init,
    get: () => snapshot,
    change,
    restore,
    validate: state => Engine.validate(state),
    balance: (state, sid) => Engine.balance(state, sid),
    pending: (state, sid) => Engine.pending(state, sid)
  });
})();
