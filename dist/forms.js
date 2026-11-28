/* Student sheets and ledger actions. All mutations use the current IndexedDB transaction. */
(() => {
  'use strict';
  const format = n => Number(Number(n).toFixed(2)).toLocaleString('zh-CN', {maximumFractionDigits:2});
  const uid = () => typeof crypto.randomUUID === 'function' ? crypto.randomUUID() :
    Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  const rounded = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const getStudent = (state, id) => {
    const s = state.students.find(s => s.id === id);
    if (!s) throw Error('学生资料已变更，请重新打开。');
    return s;
  };
  const unchanged = (old, current) => {
    if (!current || JSON.stringify(old) !== JSON.stringify(current))
      throw Error('资料已在其他页面修改，请关闭后重新打开。');
  };
  const newRecord = (id, sid, type) => ({id, sid, type, date:today(), units:type === 'lesson' ? 1 : 0, gift:0, amount:0, note:''});
  const field = (label, name, value, attrs='') => `<label class="kf-field"><span>${label}</span><input name="${name}" value="${esc(String(value ?? ''))}" ${attrs}></label>`;
  const noteField = (value, label='备注（选填）') => `<label class="kf-field"><span>${label}</span><textarea name="note" maxlength="1000" rows="2">${esc(value ?? '')}</textarea></label>`;
  const numAttrs = 'type="number" inputmode="decimal" step=".01" min="0" max="9999999.99" required';
  const primary = text => `<button type="submit" class="kf-primary">${text}</button>`;
  const errorText = '<p class="kf-error" role="alert" hidden></p>';
  const formEl = () => document.getElementById('kf-form');
  function submit(form, save) {
    let busy = false;
    form.addEventListener('submit', async e => {
      e.preventDefault();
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
    const student = id ? {...getStudent(Store.get(), id)} : {name:'',subject:'',price:0,initial:0,contact:'',note:'',archived:false};
    sheet(id ? '编辑学生' : '新增学生', `<form class="kf" id="kf-form">
      ${field('学生姓名','name',student.name,'required maxlength="60" placeholder="输入姓名或称呼"')}
      ${field('学习科目','subject',student.subject,'required maxlength="80" placeholder="如：民谣吉他" list="kf-subjects"')}
      <datalist id="kf-subjects">${Array.from(new Set(Store.get().students.map(s=>s.subject).filter(Boolean))).slice(0,30).map(t=>`<option value="${esc(t)}"></option>`).join('')}</datalist>
      <div class="kf-split">${field('单节课价格（元）','price',student.price,numAttrs)}${field('初始课时','initial',student.initial,numAttrs)}</div>
      ${field('联系方式（选填）','contact',student.contact,'maxlength="120" placeholder="手机号或微信号"')}
      ${noteField(student.note)}${errorText}${primary('保存学生')}
      ${id ? `<button type="button" class="kf-quiet" id="kf-archive">${student.archived?'恢复学生':'归档学生'}</button>` : ''}
      </form>`);
    const form = formEl();
    if (id) form.querySelector('#kf-archive').onclick = async () => {
      if (!confirm(student.archived?'恢复此学生到在读列表？':'归档后将移出在读列表，上课与缴费历史仍然保留。确认归档？')) return;
      try {
        await Store.change(st => { const current = getStudent(st,id); unchanged(student,current); current.archived = !student.archived; });
        closeSheet(); render(); toast(student.archived?'已恢复学生':'已归档学生');
      } catch(e) { toast(e.message); }
    };
    submit(form, async data => {
      const name = data.get('name').trim(), subject = data.get('subject').trim();
      if (!name || !subject) throw Error('请填写姓名和学习科目。');
      const updated = {...student,id:id||uid(),name,subject,price:Number(data.get('price')),initial:Number(data.get('initial')),contact:data.get('contact').trim(),note:data.get('note').trim()};
      await Store.change(st => {
        if (!id) st.students.push(updated);
        else { const current = getStudent(st,id); unchanged(student,current); Object.assign(current,updated); }
      });
      closeSheet(); render(); toast('已保存学生');
    });
  }
  function openProfile(id) {
    const state = Store.get(), s = getStudent(state,id);
    const history = state.records.filter(r=>r.sid===id).reverse().sort((a,b)=>b.date.localeCompare(a.date));
    sheet('学生详情', `<section class="kf" id="kf-profile">
      <div class="kf-summary"><span>${esc(s.subject)} · ${s.archived?'已归档':'在读学生'}</span><h3>${esc(s.name)}</h3><div><b>${format(Store.balance(state,id))}</b> 剩余课时</div></div>
      <div class="kf-actions">${s.archived?'':'<button class="kf-primary" data-kind="lesson">消课</button><button data-kind="payment">缴费续课</button>'}<button data-edit>编辑学生</button></div>
      <div class="kf-info">单节课 ¥${format(s.price)} · 初始 ${format(s.initial)} 课时${s.contact?`<br>联系方式　${esc(s.contact)}`:''}${s.note?`<br>备注　${esc(s.note)}`:''}</div>
      <h4>全部记录 <small>${history.length}</small></h4>
      ${history.length ? history.map((r,i)=>`<button class="kf-row" data-row="${i}"><span><strong>${r.type==='lesson'?'上课记录':'缴费记录'}</strong><small>${esc(r.date)}${r.note?' · '+esc(r.note):''}</small></span><span>${r.type==='lesson'?'−'+format(r.units)+' 课时':'¥'+format(r.amount)}${r.type==='payment'?`<small>购 ${format(r.units)} · 赠 ${format(r.gift)} 课时</small>`:''}</span></button>`).join(''):'<p class="kf-info">还没有上课或缴费记录。</p>'}
      </section>`);
    const profile = document.querySelector('#kf-profile');
    profile.querySelector('[data-edit]').onclick = ()=>openStudent(id);
    profile.querySelectorAll('[data-kind]').forEach(b=>b.onclick=()=>openEntry(id,b.dataset.kind));
    profile.querySelectorAll('[data-row]').forEach(b=>b.onclick=()=>{ const r=history[Number(b.dataset.row)]; openEntry(id,r.type,r.id); });
  }
  function openEntry(sid, type='lesson', id) {
    const state=Store.get(), student=getStudent(state,sid), lesson=type==='lesson';
    const previous=id ? state.records.find(r=>r.id===id && r.sid===sid && r.type===type) : null;
    if (id && !previous) return toast('这笔记录已变更，请刷新后重试。');
    if (!id && student.archived) return toast('请先恢复已归档学生。');
    const r=previous ? {...previous} : newRecord(uid(),sid,type);
    const options=[0.5,1,1.5,2], custom=!options.includes(r.units);
    sheet(id?'修改'+(lesson?'上课记录':'缴费记录'):lesson?'快速消课':'缴费续课', `<form class="kf" id="kf-form">
      <div class="kf-ident"><strong>${esc(student.name)}</strong><span>${esc(student.subject)} · 剩余 ${format(Store.balance(state,sid))} 课时</span></div>
      ${lesson?`<div class="kf-field"><span>本次消耗课时</span><div class="kf-chips" role="group" aria-label="课时">${[...options,'自定义'].map(v=>`<button type="button" aria-pressed="${v===r.units||(v==='自定义'&&custom)}" data-unit="${v}">${v}</button>`).join('')}</div></div><div id="kf-custom" ${custom?'':'hidden'}>${field('自定义课时','units',r.units,numAttrs.replace('min="0"','min=".01"'))}</div>`:`
      ${field('实际收款（元）','amount',r.amount,numAttrs)}
      <div class="kf-split">${field('购买课时','units',r.units,numAttrs)}${field('赠送课时','gift',r.gift,numAttrs)}</div>`}
      ${field(lesson?'上课日期':'缴费日期','date',r.date,`type="date" required max="${today()}"`)}
      ${noteField(r.note,lesson?'课堂备注（选填）':'备注（选填）')}${errorText}
      ${primary(id?'保存修改':lesson?'确认消课':'保存缴费')}${id?'<button type="button" id="kf-delete" class="kf-quiet">删除记录</button>':''}
      </form>`);
    const form=formEl();
    if (lesson) form.querySelectorAll('[data-unit]').forEach(b=>b.onclick=()=>{
      form.querySelectorAll('[data-unit]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn===b)));
      const custom=b.dataset.unit==='自定义';
      form.querySelector('#kf-custom').hidden=!custom;
      if(custom){form.elements.units.focus();form.elements.units.select();}
      else form.elements.units.value=b.dataset.unit;
    });
    if(id) form.querySelector('#kf-delete').onclick=async ()=>{
      if(!confirm('删除这笔记录？剩余课时与统计将随之更新。')) return;
      try {
        await Store.change(st=>{unchanged(r,st.records.find(x=>x.id===id));st.records=st.records.filter(x=>x.id!==id);});
        closeSheet();render();toast('记录已删除');
      } catch(e){toast(e.message);}
    };
    submit(form, async data=>{
      const updated={...r,date:data.get('date'),units:Number(data.get('units')),amount:lesson?0:Number(data.get('amount')),gift:lesson?0:Number(data.get('gift')),note:data.get('note').trim()};
      if(!lesson && !updated.amount && !updated.gift && !updated.units) throw Error('请至少填写一项收款金额、购买课时或赠送课时。');
      const available=st=>rounded(Store.balance(st,sid)+(lesson&&id?r.units:0));
      const balance=available(Store.get());
      if(lesson && updated.units>balance && !confirm(`剩余 ${format(balance)} 课时，本次消课后将欠 ${format(updated.units-balance)} 课时。确认记录？`)) return;
      await Store.change(st=>{
        const s=getStudent(st,sid);
        if(!id && s.archived) throw Error('学生已归档，请先恢复。');
        if(id) unchanged(r,st.records.find(x=>x.id===id));
        if(lesson && available(st)<updated.units && available(st)!==balance) throw Error('余额已变化，请重新确认本次消课。');
        if(id) Object.assign(st.records.find(x=>x.id===id),updated);
        else st.records.push(updated);
      });
      closeSheet();render();
      if(lesson&&!id) toast(`已消 ${format(updated.units)} 课时`,'撤销',async()=>{
        try {
          await Store.change(st=>{unchanged(updated,st.records.find(x=>x.id===r.id));st.records=st.records.filter(x=>x.id!==r.id);});
          render();toast('已撤销消课');
        } catch(e){toast(e.message);}
      });
      else toast(id?'已保存修改':'已保存缴费');
    });
  }
  Object.assign(window,{openStudent,openProfile,openEntry});
})();
