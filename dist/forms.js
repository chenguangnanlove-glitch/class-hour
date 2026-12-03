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

  function prevMonthEnd() {
    const now = new Date();
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    return Engine.dateKey(last);
  }

  function buildAgencyStatement(state, student) {
    const p = Store.pending(state, student.id);
    const lessons = state.records
      .filter(r => r.sid === student.id && r.type === 'lesson')
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    let remain = p.units;
    const picked = [];
    for (const r of lessons) {
      if (remain <= 0) break;
      const take = Engine.round2(Math.min(remain, Number(r.units) || 0));
      if (take > 0) {
        picked.push({ date: r.date, units: take, note: (r.note || '').trim() });
        remain = Engine.round2(remain - take);
      }
    }
    picked.reverse();
    const lines = [
      `【${student.name} 课时对账明细】`,
      ...picked.map(item => `${item.date}  ${format(item.units)}节${item.note ? `（${item.note}）` : ''}`),
      `合计：${format(p.units)} 节 × ¥${format(student.price)} = ¥${format(p.amount)}`
    ];
    return lines.join('\n');
  }

  function copyStatement(text) {
    const done = () => toast('已复制待结明细，可直接粘贴到微信');
    const fallback = () => {
      sheet('复制待结明细', `<div class="kf"><p class="kf-info">选中下方文字即可复制到微信。</p><textarea class="copybox" readonly style="width:100%;min-height:140px;padding:10px 12px;border-radius:12px;border:1px solid var(--line);background:var(--soft);color:inherit">${esc(text)}</textarea></div>`);
      const area = pb.querySelector('textarea');
      if (area) { area.focus(); area.select(); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  function openStudent(id, defaultBilling) {
    const initialBilling = defaultBilling || (typeof studentTab !== 'undefined' && studentTab === 'agency' ? 'postpaid' : 'prepaid');
    const student = id
      ? { ...getStudent(Store.get(), id) }
      : { name: '', subject: '', billing: initialBilling, price: initialBilling === 'postpaid' ? 80 : 0, initial: 0, contact: '', note: '', archived: false };
    let billing = student.billing === 'postpaid' ? 'postpaid' : 'prepaid';
    const subjects = Array.from(new Set(Store.get().students.map(row => row.subject).filter(Boolean))).slice(0, 30);
    const title = id ? (billing === 'postpaid' ? '编辑机构' : '编辑学生') : (billing === 'postpaid' ? '新增机构' : '新增学生');
    sheet(title, `<form class="kf" id="kf-form">
      <div class="kf-field">
        <span>计费模式</span>
        <div class="kf-seg" role="group" aria-label="计费模式">
          <button type="button" data-bill="prepaid" aria-pressed="${billing === 'prepaid'}">私教 · 预付扣课</button>
          <button type="button" data-bill="postpaid" aria-pressed="${billing === 'postpaid'}">机构 · 按次记薪</button>
        </div>
      </div>
      <label class="kf-field"><span id="kf-lbl-name">${billing === 'postpaid' ? '机构名称' : '学生姓名'}</span><input name="name" value="${esc(student.name)}" required maxlength="60" placeholder="${billing === 'postpaid' ? '如：星海琴行' : '输入姓名或称呼'}"></label>
      <label class="kf-field"><span id="kf-lbl-subject">${billing === 'postpaid' ? '授课科目' : '学习科目'}</span><input name="subject" value="${esc(student.subject)}" required maxlength="80" placeholder="${billing === 'postpaid' ? '如：吉他 / 尤克里里' : '如：民谣吉他'}" list="kf-subjects"></label>
      <datalist id="kf-subjects">${subjects.map(item => `<option value="${esc(item)}"></option>`).join('')}</datalist>
      <div class="kf-split">
        <label class="kf-field"><span id="kf-lbl-price">${billing === 'postpaid' ? '单节课时费（元）' : '单节课价格（元）'}</span><input name="price" value="${esc(String(student.price ?? 0))}" ${numAttrs}></label>
        <div id="kf-initial-wrap" ${billing === 'postpaid' ? 'hidden' : ''}>${field('初始课时', 'initial', student.initial, numAttrs)}</div>
      </div>
      <p class="kf-info" id="kf-bill-info">${billing === 'postpaid' ? '1 家机构建 1 个账户，上课直接累加待结节数，发薪时一键结算，不触发低余课提醒。' : '单节课价格用来在缴费时估算购买课时，估完仍可改。初始课时是开始用这本账时已经剩下的课。'}</p>
      ${field('联系方式（选填）', 'contact', student.contact, 'maxlength="120" placeholder="手机号、微信号或教务对接人"')}
      ${noteField(student.note)}
      ${errorText}
      <button type="submit" class="kf-primary" id="kf-save-btn">${billing === 'postpaid' ? '保存机构' : '保存学生'}</button>
      ${id ? `<button type="button" class="kf-quiet" id="kf-archive">${student.archived ? (billing === 'postpaid' ? '恢复机构' : '恢复学生') : (billing === 'postpaid' ? '归档机构' : '归档学生')}</button>` : ''}
    </form>`);
    const form = document.getElementById('kf-form');
    const applyBillingUI = () => {
      const isAg = billing === 'postpaid';
      form.querySelectorAll('[data-bill]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.bill === billing)));
      form.querySelector('#kf-lbl-name').textContent = isAg ? '机构名称' : '学生姓名';
      form.elements.name.placeholder = isAg ? '如：星海琴行' : '输入姓名或称呼';
      form.querySelector('#kf-lbl-subject').textContent = isAg ? '授课科目' : '学习科目';
      form.elements.subject.placeholder = isAg ? '如：吉他 / 尤克里里' : '如：民谣吉他';
      form.querySelector('#kf-lbl-price').textContent = isAg ? '单节课时费（元）' : '单节课价格（元）';
      form.querySelector('#kf-initial-wrap').hidden = isAg;
      form.querySelector('#kf-bill-info').textContent = isAg
        ? '1 家机构建 1 个账户，上课直接累加待结节数，发薪时一键结算，不触发低余课提醒。'
        : '单节课价格用来在缴费时估算购买课时，估完仍可改。初始课时是开始用这本账时已经剩下的课。';
      form.querySelector('#kf-save-btn').textContent = isAg ? '保存机构' : '保存学生';
      pt.textContent = id ? (isAg ? '编辑机构' : '编辑学生') : (isAg ? '新增机构' : '新增学生');
    };
    form.querySelectorAll('[data-bill]').forEach(btn => {
      btn.onclick = () => { billing = btn.dataset.bill; applyBillingUI(); };
    });
    if (id) {
      form.querySelector('#kf-archive').onclick = async () => {
        const next = !student.archived;
        const targetWord = billing === 'postpaid' ? '机构' : '学生';
        const message = next
          ? '归档后不出现在今日课表和列表里。历史记录都在。恢复后，每周固定课会继续出现。'
          : '恢复后会重新出现在列表，每周固定课也会继续。';
        if (!window.confirm(next ? `归档这个${targetWord}？\n` + message : message)) return;
        try {
          await Store.change(state => {
            const current = getStudent(state, id);
            unchanged(student, current);
            current.archived = next;
          });
          closeSheet();
          render();
          toast(next ? `已归档${targetWord}` : `已恢复${targetWord}`);
        } catch (error) { toast(error.message); }
      };
    }
    bind(form, async data => {
      const name = String(data.get('name') || '').trim();
      const subject = String(data.get('subject') || '').trim();
      if (!name || !subject) throw new Error(billing === 'postpaid' ? '请填写机构名称和授课科目。' : '请填写姓名和学习科目。');
      const updated = {
        ...student,
        id: id || uid(),
        name,
        subject,
        billing,
        price: Number(data.get('price')),
        initial: billing === 'postpaid' ? (id ? student.initial : 0) : Number(data.get('initial')),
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
      if (!id && typeof studentTab !== 'undefined') studentTab = billing === 'postpaid' ? 'agency' : 'active';
      closeSheet();
      render();
      toast(billing === 'postpaid' ? '已保存机构' : '已保存学生');
    });
  }

  function recordTitle(record, agency) {
    if (agency) return record.type === 'payment' ? '工资结算' : '机构记课';
    if (record.type === 'payment') return '缴费记录';
    return record.reason === 'leave' ? '当日请假扣课' : '上课记录';
  }

  function openProfile(id) {
    const state = Store.get();
    const student = getStudent(state, id);
    const agency = Engine.isAgency(student);
    const history = state.records.filter(record => record.sid === id).slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    if (agency) {
      const p = Store.pending(state, id);
      sheet('机构详情', `<section class="kf" id="kf-profile">
        <div class="kf-summary"><span>${esc(student.subject)} · ${student.archived ? '已归档' : '机构 · 按次记薪'}</span><h3>${esc(student.name)}</h3><div><b>${format(p.units)}</b> 待结课时 <small style="font-size:14px;font-weight:600;opacity:.8">（约 ¥${format(p.amount)}）</small></div></div>
        <div class="kf-actions">${student.archived ? '' : '<button type="button" class="kf-primary" data-kind="lesson">记课</button><button type="button" data-kind="payment">结算工资</button>'}<button type="button" data-edit>编辑机构</button></div>
        ${p.units > 0 ? `<button type="button" class="kf-copy-btn" id="kf-copy-stmt">${icon('copy')}<span>一键复制待结明细（发微信对账）</span></button>` : ''}
        <div class="kf-info">单节课时费 ¥${format(student.price)} · 累计已结 ¥${format(p.paidAmount)}（${format(p.settled)} 节）${student.contact ? `<br>对接人　${esc(student.contact)}` : ''}${student.note ? `<br>备注　${esc(student.note)}` : ''}</div>
        ${Sched.profileHtml(id)}
        <h4>全部记录 <small>${history.length}</small></h4>
        ${history.length ? history.map((record, index) => {
          const note = (record.note || '').trim();
          return `<button type="button" class="kf-row" data-row="${index}"><span><strong>${recordTitle(record, true)}</strong><small>${esc(record.date)}${note ? ' · ' + esc(note) : ''}</small></span><span>${record.type === 'lesson' ? '+' + format(record.units) + ' 课时' : '¥' + format(record.amount)}${record.type === 'payment' ? `<small>结 ${format(record.units)} 课时</small>` : ''}</span></button>`;
        }).join('') : '<p class="kf-info">还没有记课或结算记录。</p>'}
      </section>`);
      const profile = document.getElementById('kf-profile');
      const copyBtn = profile.querySelector('#kf-copy-stmt');
      if (copyBtn) copyBtn.onclick = () => copyStatement(buildAgencyStatement(Store.get(), student));
      profile.querySelector('[data-edit]').onclick = () => openStudent(id);
      profile.querySelectorAll('[data-kind]').forEach(button => { button.onclick = () => openEntry(id, button.dataset.kind); });
      profile.querySelectorAll('[data-row]').forEach(button => {
        button.onclick = () => {
          const record = history[Number(button.dataset.row)];
          openEntry(id, record.type, record.id);
        };
      });
      return;
    }
    sheet('学生详情', `<section class="kf" id="kf-profile">
      <div class="kf-summary"><span>${esc(student.subject)} · ${student.archived ? '已归档' : '在读学生'}</span><h3>${esc(student.name)}</h3><div><b>${format(Store.balance(state, id))}</b> 剩余课时</div></div>
      <div class="kf-actions">${student.archived ? '' : '<button type="button" class="kf-primary" data-kind="lesson">消课</button><button type="button" data-kind="payment">缴费续课</button>'}<button type="button" data-edit>编辑学生</button></div>
      <div class="kf-info">单节课 ¥${format(student.price)} · 初始 ${format(student.initial)} 课时${student.contact ? `<br>联系方式　${esc(student.contact)}` : ''}${student.note ? `<br>备注　${esc(student.note)}` : ''}</div>
      ${Sched.profileHtml(id)}
      <h4>全部记录 <small>${history.length}</small></h4>
      ${history.length ? history.map((record, index) => {
        const note = (record.note || '').trim();
        const repeated = !note || note === '当日请假（扣课时）' || note === '当日请假扣课' || (record.reason === 'leave' && note.includes('当日请假'));
        return `<button type="button" class="kf-row" data-row="${index}"><span><strong>${recordTitle(record, false)}</strong><small>${esc(record.date)}${repeated ? '' : ' · ' + esc(note)}</small></span><span>${record.type === 'lesson' ? '−' + format(record.units) + ' 课时' : '¥' + format(record.amount)}${record.type === 'payment' ? `<small>购 ${format(record.units)} · 赠 ${format(record.gift)} 课时</small>` : ''}</span></button>`;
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
    const agency = Engine.isAgency(student);
    const lesson = type === 'lesson';
    const previous = id ? state.records.find(record => record.id === id && record.sid === sid && record.type === type) : null;
    if (id && !previous) { toast('这笔记录已变更，请刷新后重试。'); return; }
    if (!id && student.archived) { toast(agency ? '请先恢复已归档机构。' : '请先恢复已归档学生。'); return; }
    const pNow = agency ? Store.pending(state, sid) : null;
    const record = previous ? { ...previous } : {
      id: uid(), sid, type, date: today(),
      units: lesson ? (agency ? 4 : 1) : (agency ? pNow.units : 0),
      gift: 0,
      amount: (!lesson && agency) ? pNow.amount : 0,
      note: '', reason: ''
    };
    const options = agency ? [1, 2, 3, 4, 6] : [0.5, 1, 1.5, 2];
    const custom = !options.includes(record.units);

    if (agency) {
      const sheetTitle = id ? ('修改' + (lesson ? '机构记课' : '工资结算')) : (lesson ? '机构记课' : '结算工资');
      const identSub = `${esc(student.subject)} · ¥${format(student.price)}/节 · 当前待结 ${format(pNow.units)} 节`;
      sheet(sheetTitle, `<form class="kf" id="kf-form">
        <div class="kf-ident"><strong>${esc(student.name)}</strong><span>${identSub}</span></div>
        ${lesson
          ? `<div class="kf-field"><span>本次上课节数</span><div class="kf-chips" role="group" aria-label="节数">${[...options, '自定义'].map(value => `<button type="button" aria-pressed="${value === record.units || (value === '自定义' && custom)}" data-unit="${value}">${value}</button>`).join('')}</div></div>
             <div id="kf-custom" ${custom ? '' : 'hidden'}>${field('自定义节数', 'units', record.units, numAttrs.replace('min="0"', 'min=".01"'))}</div>
             <p class="kf-info" id="kf-est">本次约计 ¥${format(Engine.round2(record.units * student.price))}</p>`
          : `<div class="kf-split">${field('结算节数', 'units', record.units, numAttrs)}${field('实收金额（元）', 'amount', record.amount, numAttrs)}</div>
             <p class="kf-warn" id="kf-diff" hidden></p>`}
        <label class="kf-field">
          <span>${lesson ? '上课日期' : '入账日期（次月发薪可改上月末）'}</span>
          ${lesson
            ? `<input name="date" value="${esc(record.date)}" type="date" required max="${today()}">`
            : `<div class="kf-date-row"><input name="date" value="${esc(record.date)}" type="date" required max="${today()}"><button type="button" class="kf-mini-btn" id="kf-prev-month">改上月末</button></div>`}
        </label>
        ${noteField(record.note, lesson ? '备注（选填，如：周六串课 / 代课）' : '备注（选填，如：含全勤奖 / 扣调休）')}
        ${errorText}
        <button type="submit" class="kf-primary">${id ? '保存修改' : lesson ? '确认记课' : '确认入账'}</button>
        ${id ? '<button type="button" id="kf-delete" class="kf-quiet">删除记录</button>' : ''}
      </form>`);
      const form = document.getElementById('kf-form');
      if (lesson) {
        const estEl = form.querySelector('#kf-est');
        const syncEst = () => {
          const u = Number(form.elements.units.value) || 0;
          estEl.textContent = `本次约计 ¥${format(Engine.round2(u * student.price))}`;
        };
        form.elements.units.addEventListener('input', syncEst);
        form.querySelectorAll('[data-unit]').forEach(button => {
          button.onclick = () => {
            form.querySelectorAll('[data-unit]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
            const isCustom = button.dataset.unit === '自定义';
            form.querySelector('#kf-custom').hidden = !isCustom;
            if (isCustom) { form.elements.units.focus(); form.elements.units.select(); }
            else { form.elements.units.value = button.dataset.unit; syncEst(); }
          };
        });
      } else {
        const diffEl = form.querySelector('#kf-diff');
        let amountTouched = !!id;
        const syncDiff = () => {
          const u = Number(form.elements.units.value) || 0;
          const a = Number(form.elements.amount.value) || 0;
          const expected = Engine.round2(u * student.price);
          const diff = Engine.round2(a - expected);
          if (Math.abs(diff) >= 0.01) {
            diffEl.hidden = false;
            diffEl.textContent = `按单价应结 ¥${format(expected)}，本次${diff > 0 ? '多收' : '少收'} ¥${format(Math.abs(diff))}（可在备注注明奖金或扣款，系统将按实收计入总收入）。`;
          } else {
            diffEl.hidden = true;
          }
        };
        form.elements.units.addEventListener('input', () => {
          if (!amountTouched && student.price > 0) {
            const u = Number(form.elements.units.value) || 0;
            form.elements.amount.value = String(Engine.round2(u * student.price));
          }
          syncDiff();
        });
        form.elements.amount.addEventListener('input', () => {
          amountTouched = true;
          syncDiff();
        });
        syncDiff();
        const prevBtn = form.querySelector('#kf-prev-month');
        if (prevBtn) {
          prevBtn.onclick = () => {
            const d = prevMonthEnd();
            form.elements.date.value = d;
            toast(`入账日期已设为 ${d}`);
          };
        }
      }
      if (id) {
        form.querySelector('#kf-delete').onclick = async () => {
          if (!window.confirm('删除这笔记录？待结课时会按账本重算。如果它关联了课表上的一节课，那一节会回到未登记。')) return;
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
          gift: 0,
          note: String(data.get('note') || '').trim(),
          reason: lesson ? 'class' : ''
        };
        if (!lesson && !updated.amount && !updated.units) {
          throw new Error('请填写结算节数或实收金额。');
        }
        await Store.change(current => {
          const row = getStudent(current, sid);
          if (!id && row.archived) throw new Error('机构已归档，请先恢复。');
          if (id) unchanged(record, current.records.find(item => item.id === id));
          if (id) Object.assign(current.records.find(item => item.id === id), updated);
          else current.records.push(updated);
        });
        closeSheet();
        render();
        if (!id) {
          const msg = lesson ? `已记 ${format(updated.units)} 课时` : `已结算 ${format(updated.units)} 课时，实收 ¥${format(updated.amount)}`;
          toast(msg, '撤销', async () => {
            try {
              await Store.change(current => {
                unchanged(updated, current.records.find(item => item.id === record.id));
                current.records = current.records.filter(item => item.id !== record.id);
              });
              render();
              toast(lesson ? '已撤销记课' : '已撤销结算');
            } catch (error) { toast(error.message); }
          });
        } else toast('已保存修改');
      });
      return;
    }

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
