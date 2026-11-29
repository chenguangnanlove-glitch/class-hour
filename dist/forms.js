/* 学生资料、消课与缴费。金额和课时都写入同一本账。 */
(() => {
  'use strict';
  const uid = () => Engine.uid();
  const format = n => Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const getStudent = (state, id) => {
    const student = state.students.find(row => row.id === id);
    if (!student) throw new Error('学生资料已变更，请重新打开。');
    return student;
  };
  const unchanged = (oldRow, current) => {
    if (!current || JSON.stringify(oldRow) !== JSON.stringify(current)) {
      throw new Error('资料已在其他页面修改，请关闭后重新打开。');
    }
  };
  const field = (label, name, value, attrs) =>
    `<label class="kf-field"><span>${label}</span><input name="${name}" value="${esc(String(value ?? ''))}" ${attrs || ''}></label>`;
  const noteField = (value, label) =>
    `<label class="kf-field"><span>${label || '备注（选填）'}</span><textarea name="note" maxlength="1000" rows="2">${esc(value || '')}</textarea></label>`;
  const numAttrs = 'type="number" inputmode="decimal" step=".01" min="0" max="9999999.99" required';
  const errorText = '<p class="kf-error" role="alert" hidden></p>';

  function bind(form, save) {
    let busy = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      const button = form.querySelector('[type=submit]');
      button.disabled = true;
      const error = form.querySelector('.kf-error');
      error.hidden = true;
      try { await save(new FormData(form)); }
      catch (err) { error.hidden = false; error.textContent = err.message || '保存失败，请重试。'; }
      finally { button.disabled = false; busy = false; }
    });
  }

  function openStudent(id) {
    const student = id
      ? { ...getStudent(Store.get(), id) }
      : { name: '', subject: '', price: 0, initial: 0, contact: '', note: '', archived: false };
    const subjects = Array.from(new Set(Store.get().students.map(row => row.subject).filter(Boolean))).slice(0, 30);
    sheet(id ? '编辑学生' : '新增学生', `<form class="kf" id="kf-form">
      ${field('学生姓名', 'name', student.name, 'required maxlength="60" placeholder="输入姓名或称呼"')}
      ${field('学习科目', 'subject', student.subject, 'required maxlength="80" placeholder="如：民谣吉他" list="kf-subjects"')}
      <datalist id="kf-subjects">${subjects.map(item => `<option value="${esc(item)}"></option>`).join('')}</datalist>
      <div class="kf-split">
        ${field('单节课价格（元）', 'price', student.price, numAttrs)}
        ${field('初始课时', 'initial', student.initial, numAttrs)}
      </div>
      <p class="kf-info">单节课价格用来在缴费时估算购买课时，估完仍可改。初始课时是开始用这本账时已经剩下的课。</p>
      ${field('联系方式（选填）', 'contact', student.contact, 'maxlength="120" placeholder="手机号或微信号"')}
      ${noteField(student.note)}
      ${errorText}
      <button type="submit" class="kf-primary">保存学生</button>
      ${id ? `<button type="button" class="kf-quiet" id="kf-archive">${student.archived ? '恢复学生' : '归档学生'}</button>` : ''}
    </form>`);
    const form = document.getElementById('kf-form');
    if (id) {
      form.querySelector('#kf-archive').onclick = async () => {
        const next = !student.archived;
        const message = next
          ? '归档后不出现在今日课表和在读列表里。上课、缴费和已经记过的课还在。恢复后，每周固定课会继续出现。'
          : '恢复后会出现在在读列表，每周固定课也会继续。';
        if (!window.confirm(next ? '归档这位学生？\n' + message : message)) return;
        try {
          await Store.change(state => {
            const current = getStudent(state, id);
            unchanged(student, current);
            current.archived = next;
          });
          closeSheet();
          render();
          toast(next ? '已归档学生' : '已恢复学生');
        } catch (error) { toast(error.message); }
      };
    }
    bind(form, async data => {
      const name = String(data.get('name') || '').trim();
      const subject = String(data.get('subject') || '').trim();
      if (!name || !subject) throw new Error('请填写姓名和学习科目。');
      const updated = {
        ...student,
        id: id || uid(),
        name,
        subject,
        price: Number(data.get('price')),
        initial: Number(data.get('initial')),
        contact: String(data.get('contact') || '').trim(),
        note: String(data.get('note') || '').trim()
      };
      await Store.change(state => {
        if (!id) state.students.push(updated);
        else {
          const current = getStudent(state, id);
          unchanged(student, current);
          Object.assign(current, updated);
        }
      });
      closeSheet();
      render();
      toast('已保存学生');
    });
  }

  function recordTitle(record) {
    if (record.type === 'payment') return '缴费记录';
    return record.reason === 'leave' ? '当日请假扣课' : '上课记录';
  }

  function openProfile(id) {
    const state = Store.get();
    const student = getStudent(state, id);
    const history = state.records.filter(record => record.sid === id).slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    sheet('学生详情', `<section class="kf" id="kf-profile">
      <div class="kf-summary"><span>${esc(student.subject)} · ${student.archived ? '已归档' : '在读学生'}</span><h3>${esc(student.name)}</h3><div><b>${format(Store.balance(state, id))}</b> 剩余课时</div></div>
      <div class="kf-actions">${student.archived ? '' : '<button type="button" class="kf-primary" data-kind="lesson">消课</button><button type="button" data-kind="payment">缴费续课</button>'}<button type="button" data-edit>编辑学生</button></div>
      <div class="kf-info">单节课 ¥${format(student.price)} · 初始 ${format(student.initial)} 课时${student.contact ? `<br>联系方式　${esc(student.contact)}` : ''}${student.note ? `<br>备注　${esc(student.note)}` : ''}</div>
      ${Sched.profileHtml(id)}
      <h4>全部记录 <small>${history.length}</small></h4>
      ${history.length ? history.map((record, index) => {
        const note = (record.note || '').trim();
        const repeated = !note || note === '当日请假（扣课时）' || note === '当日请假扣课' || (record.reason === 'leave' && note.includes('当日请假'));
        return `<button type="button" class="kf-row" data-row="${index}"><span><strong>${recordTitle(record)}</strong><small>${esc(record.date)}${repeated ? '' : ' · ' + esc(note)}</small></span><span>${record.type === 'lesson' ? '−' + format(record.units) + ' 课时' : '¥' + format(record.amount)}${record.type === 'payment' ? `<small>购 ${format(record.units)} · 赠 ${format(record.gift)} 课时</small>` : ''}</span></button>`;
      }).join('') : '<p class="kf-info">还没有上课或缴费记录。</p>'}
    </section>`);
    const profile = document.getElementById('kf-profile');
    profile.querySelector('[data-edit]').onclick = () => openStudent(id);
    profile.querySelectorAll('[data-kind]').forEach(button => { button.onclick = () => openEntry(id, button.dataset.kind); });
    profile.querySelectorAll('[data-row]').forEach(button => {
      button.onclick = () => {
        const record = history[Number(button.dataset.row)];
        openEntry(id, record.type, record.id);
      };
    });
  }

  function openEntry(sid, type, id) {
    const state = Store.get();
    const student = getStudent(state, sid);
    const lesson = type === 'lesson';
    const previous = id ? state.records.find(record => record.id === id && record.sid === sid && record.type === type) : null;
    if (id && !previous) { toast('这笔记录已变更，请刷新后重试。'); return; }
    if (!id && student.archived) { toast('请先恢复已归档学生。'); return; }
    const record = previous ? { ...previous } : {
      id: uid(), sid, type, date: today(), units: lesson ? 1 : 0, gift: 0, amount: 0, note: '', reason: ''
    };
    const options = [0.5, 1, 1.5, 2];
    const custom = !options.includes(record.units);
    const priceHint = student.price > 0
      ? `按单节课 ¥${format(student.price)} 估算购买课时，估算结果仍可修改。`
      : '还没有填写单节课价格，请直接填写购买课时。';
    sheet(id ? '修改' + (lesson ? '上课记录' : '缴费记录') : lesson ? '快速消课' : '缴费续课', `<form class="kf" id="kf-form">
      <div class="kf-ident"><strong>${esc(student.name)}</strong><span>${esc(student.subject)} · 剩余 ${format(Store.balance(state, sid))} 课时</span></div>
      ${lesson ? `<div class="kf-field"><span>本次消耗课时</span><div class="kf-chips" role="group" aria-label="课时">${[...options, '自定义'].map(value => `<button type="button" aria-pressed="${value === record.units || (value === '自定义' && custom)}" data-unit="${value}">${value}</button>`).join('')}</div></div><div id="kf-custom" ${custom ? '' : 'hidden'}>${field('自定义课时', 'units', record.units, numAttrs.replace('min="0"', 'min=".01"'))}</div>` : `
      ${field('实际收款（元）', 'amount', record.amount, numAttrs)}
      <p class="kf-info" id="kf-suggest">${priceHint}</p>
      <div class="kf-split">${field('购买课时', 'units', record.units, numAttrs)}${field('赠送课时', 'gift', record.gift, numAttrs)}</div>`}
      ${field(lesson ? '上课日期' : '缴费日期', 'date', record.date, `type="date" required max="${today()}"`)}
      ${noteField(record.note, lesson ? '课堂备注（选填）' : '备注（选填）')}
      ${errorText}
      <button type="submit" class="kf-primary">${id ? '保存修改' : lesson ? '确认消课' : '保存缴费'}</button>
      ${id ? '<button type="button" id="kf-delete" class="kf-quiet">删除记录</button>' : ''}
    </form>`);
    const form = document.getElementById('kf-form');
    if (lesson) {
      form.querySelectorAll('[data-unit]').forEach(button => {
        button.onclick = () => {
          form.querySelectorAll('[data-unit]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
          const isCustom = button.dataset.unit === '自定义';
          form.querySelector('#kf-custom').hidden = !isCustom;
          if (isCustom) { form.elements.units.focus(); form.elements.units.select(); }
          else form.elements.units.value = button.dataset.unit;
        };
      });
    } else if (!id && student.price > 0) {
      let touched = false;
      form.elements.units.addEventListener('input', () => { touched = true; });
      form.elements.amount.addEventListener('input', () => {
        if (touched) return;
        const amount = form.elements.amount.valueAsNumber;
        if (!Number.isFinite(amount) || amount < 0) return;
        form.elements.units.value = String(Engine.round2(amount / student.price));
      });
    }
    if (id) {
      form.querySelector('#kf-delete').onclick = async () => {
        if (!window.confirm('删除这笔记录？剩余课时会按账本重算。如果它关联了课表上的一节课，那一节会回到未登记。')) return;
        try {
          await Store.change(current => {
            unchanged(record, current.records.find(row => row.id === id));
            current.records = current.records.filter(row => row.id !== id);
          });
          closeSheet();
          render();
          toast('记录已删除');
        } catch (error) { toast(error.message); }
      };
    }
    bind(form, async data => {
      const updated = {
        ...record,
        date: data.get('date'),
        units: Number(data.get('units')),
        amount: lesson ? 0 : Number(data.get('amount')),
        gift: lesson ? 0 : Number(data.get('gift')),
        note: String(data.get('note') || '').trim(),
        reason: lesson ? (record.reason === 'leave' ? 'leave' : '') : ''
      };
      if (!lesson && !updated.amount && !updated.gift && !updated.units) {
        throw new Error('请至少填写一项收款金额、购买课时或赠送课时。');
      }
      const available = current => Engine.round2(Store.balance(current, sid) + (lesson && id && record.reason !== 'leave' ? record.units : 0) + (lesson && id && record.reason === 'leave' ? record.units : 0));
      const balanceNow = available(Store.get());
      if (lesson && updated.units > balanceNow && !window.confirm(`剩余 ${format(balanceNow)} 课时，本次消课后将欠 ${format(Engine.round2(updated.units - balanceNow))} 课时。确认记录？`)) return;
      await Store.change(current => {
        const row = getStudent(current, sid);
        if (!id && row.archived) throw new Error('学生已归档，请先恢复。');
        if (id) unchanged(record, current.records.find(item => item.id === id));
        const nextBalance = available(current);
        if (lesson && nextBalance < updated.units && nextBalance !== balanceNow) throw new Error('余额已变化，请重新确认本次消课。');
        if (id) Object.assign(current.records.find(item => item.id === id), updated);
        else current.records.push(updated);
      });
      closeSheet();
      render();
      if (lesson && !id) {
        toast(`已消 ${format(updated.units)} 课时`, '撤销', async () => {
          try {
            await Store.change(current => {
              unchanged(updated, current.records.find(item => item.id === record.id));
              current.records = current.records.filter(item => item.id !== record.id);
            });
            render();
            toast('已撤销消课');
          } catch (error) { toast(error.message); }
        });
      } else toast(id ? '已保存修改' : '已保存缴费');
    });
  }

  window.openStudent = openStudent;
  window.openProfile = openProfile;
  window.openEntry = openEntry;
})();
