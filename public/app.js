'use strict';

const TZ = 'Africa/Cairo';
const state = {
  me: null, tab: 'today', month: monthNow(), notifUnread: 0,
  adminTab: 'employees', adminEmployeeId: null, adminMonth: monthNow(),
  clockTimer: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');

function monthNow() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(new Date());
  return p.slice(0, 7);
}

function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 2)));
}

function dayLabel(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date(Date.UTC(y, m - 1, d, 12)));
}

function fmtHours(h) {
  if (h == null) return '—';
  const hours = Math.floor(h);
  const mins = Math.round((h - hours) * 60);
  return `${hours}:${pad(mins)}`;
}

function toast(msg, kind = 'ok') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast show${kind === 'error' ? ' error' : ''}`;
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.className = 'toast'; }, 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }
  if (res.status === 401) { showLogin(); throw new Error(data.error || 'الجلسة منتهية'); }
  if (!res.ok) throw new Error(data.error || 'حصل خطأ، جرّب تاني.');
  return data;
}

const ICONS = {
  today: '<path d="M12 3v9l6 3"/><circle cx="12" cy="12" r="9"/>',
  history: '<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 2v4M16 2v4M3 10h18M8 15h3"/>',
  leave: '<path d="M8 2v4M16 2v4"/><rect x="3" y="4" width="18" height="17" rx="3"/><path d="M12 11v6M9 14h6"/>',
  bell: '<path d="M18 8a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7"/><path d="M10.5 20a2 2 0 0 0 3 0"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
  admin: '<path d="M12 3l8 4v5c0 5-3.4 8.3-8 9-4.6-.7-8-4-8-9V7l8-4z"/><path d="M9 12l2 2 4-4"/>',
  geo: '<path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/>',
};

function can(key) {
  return !!(state.me && state.me.permissions && state.me.permissions.includes(key));
}
function canAny(keys) { return keys.some(can); }

function navHtml() {
  const items = [];
  if (canAny(['attendance.check_in', 'attendance.check_out'])) items.push(['today', 'اليوم', ICONS.today]);
  if (can('attendance.history_own')) items.push(['history', 'السجل', ICONS.history]);
  if (canAny(['leave.submit', 'correction.submit'])) items.push(['leave', 'الإجازات', ICONS.leave]);
  items.push(['notifications', 'الإشعارات', ICONS.bell]);
  items.push(['profile', 'الملف', ICONS.user]);
  if (canAny(['admin.employees.manage', 'admin.records.view_all', 'admin.requests.review', 'admin.permissions.manage', 'admin.overtime.approve'])) items.push(['admin', 'الإدارة', ICONS.admin]);
  return items.map(([key, label, icon]) => `
    <button class="nav-btn ${state.tab === key ? 'active' : ''}" data-tab="${key}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>
      <span>${label}</span>
      ${key === 'notifications' && state.notifUnread ? `<span class="nav-badge">${state.notifUnread}</span>` : ''}
    </button>`).join('');
}

const ROLE_LABELS = { admin: 'أدمن', supervisor: 'مشرف', employee: 'موظف' };
function roleLabel(role) { return ROLE_LABELS[role] || role; }

function statusChip(status) {
  const map = {
    present: ['حاضر', ''],
    open: ['مسجّل حضور', 'blue'],
    absent: ['غايب', 'red'],
    pending: ['قيد المراجعة', 'amber'],
    approved: ['معتمد', ''],
    rejected: ['مرفوض', 'red'],
    late: ['متأخر', 'amber'],
  };
  const [label, cls] = map[status] || [status, 'grey'];
  return `<span class="pill ${cls}"><span class="dot"></span>${esc(label)}</span>`;
}

function summaryHtml(s) {
  return `
    <div class="summary-grid">
      <div class="sum-item"><div class="v">${s.present_days}</div><div class="k">حاضر</div></div>
      <div class="sum-item red"><div class="v">${s.absent_days}</div><div class="k">غائب</div></div>
      <div class="sum-item blue"><div class="v">${s.leave_days}</div><div class="k">في إجازة</div></div>
      <div class="sum-item amber"><div class="v">${s.late_days}</div><div class="k">متأخر</div></div>
      <div class="sum-item"><div class="v">${fmtHours(s.net_hours)}</div><div class="k">صافي العمل</div></div>
      <div class="sum-item"><div class="v">${fmtHours(s.overtime_approved_hours)}</div><div class="k">عمل إضافي معتمد</div></div>
    </div>`;
}

/* ---------------- views ---------------- */
function viewToday() {
  return `
    <div id="trackBanner"></div>
    <div class="card clock-card">
      <div class="clock-time" id="clockTime">--:--:--</div>
      <div class="clock-date" id="clockDate">—</div>
      <div class="clock-status" id="clockStatus"><span class="pill grey"><span class="dot"></span>جاري التحميل…</span></div>
    </div>
    <div class="card">
      <div class="actions">
        <button class="btn btn-primary" id="checkInBtn" disabled>تسجيل الحضور</button>
        <button class="btn btn-outline" id="checkOutBtn" disabled>تسجيل الانصراف</button>
      </div>
      <p class="geo-note" id="geoNote">اللوكيشن بيتسجل مع الحضور والانصراف بس.</p>
    </div>
    <div class="card">
      <div class="card-title"><h2>ملخص الشهر</h2><span class="sub" id="summaryMonth">${monthLabel(monthNow())}</span></div>
      <div id="summaryBody"><div class="empty">جاري التحميل…</div></div>
    </div>`;
}

async function loadToday() {
  const [today, hist] = await Promise.all([api('/api/today'), api(`/api/history?month=${monthNow()}`)]);
  $('#summaryBody').innerHTML = summaryHtml(hist.summary);

  const rec = today.record;
  const statusEl = $('#clockStatus');
  if (today.on_leave && !rec) statusEl.innerHTML = `<span class="pill blue"><span class="dot"></span>في إجازة معتمدة النهارده</span>`;
  else if (rec && rec.check_out) statusEl.innerHTML = `<span class="pill grey"><span class="dot"></span>تم تسجيل الانصراف ${rec.check_out}</span>`;
  else if (rec && rec.check_in) statusEl.innerHTML = `<span class="pill"><span class="dot"></span>حاضر من ${rec.check_in}${rec.late_minutes ? ` · متأخر ${rec.late_minutes} دقيقة` : ''}</span>`;
  else statusEl.innerHTML = `<span class="pill amber"><span class="dot"></span>لسه مسجلتش حضور النهارده</span>`;

  if (!canAny(['attendance.check_in', 'attendance.check_out'])) {
    $('#geoNote').textContent = 'مالكش صلاحية تسجيل حضور أو انصراف. كلّم الأدمن.';
  }
  const inBtn = $('#checkInBtn');
  const outBtn = $('#checkOutBtn');
  inBtn.disabled = !today.can_check_in;
  outBtn.disabled = !today.can_check_out;
  inBtn.textContent = rec && rec.check_in ? `مسجّل حضور ${rec.check_in}` : 'تسجيل الحضور';
  outBtn.textContent = rec && rec.check_out ? `مسجّل انصراف ${rec.check_out}` : 'تسجيل الانصراف';
  inBtn.onclick = () => punch('in', inBtn);
  outBtn.onclick = () => punch('out', outBtn);
  await syncTracking();
}

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('المتصفح مش بيدعم تحديد الموقع.'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => reject(new Error(err.code === 1
        ? 'لازم تسمح للمتصفح بالوصول للوكيشن عشان نقدر نسجّل.'
        : 'مش قادرين نحدد مكانك. جرّب تاني في مكان مفتوح.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}

async function punch(kind, btn) {
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'بنجيب اللوكيشن…';
  try {
    const geo = await getPosition();
    btn.textContent = 'بنحفظ…';
    const res = await api(`/api/${kind === 'in' ? 'check-in' : 'check-out'}`, { method: 'POST', body: geo });
    toast(kind === 'in' ? 'تم تسجيل حضورك' : 'تم تسجيل انصرافك');
    if (kind === 'in') startTracking(); else stopTracking();
    if (kind === 'in' && res.late_minutes > 0) toast(`سجّلت متأخر ${res.late_minutes} دقيقة`, 'error');
    await loadToday();
    refreshBadge();
  } catch (err) {
    toast(err.message, 'error');
    btn.disabled = false;
    btn.textContent = original;
  }
}

function viewHistory() {
  return `
    <div class="card">
      <div class="month-bar">
        <h2 style="font-size:15.5px">السجل التاريخي</h2>
        <input type="month" id="monthPicker" value="${state.month}" />
      </div>
      <div id="historyBody"><div class="empty">جاري التحميل…</div></div>
    </div>
    <div class="card">
      <div class="card-title"><h2>ملخص ${monthLabel(state.month)}</h2></div>
      <div id="historySummary"><div class="empty">—</div></div>
    </div>`;
}

async function loadHistory() {
  const data = await api(`/api/history?month=${state.month}`);
  $('#historySummary').innerHTML = summaryHtml(data.summary);
  const body = $('#historyBody');
  if (!data.rows.length) {
    body.innerHTML = '<div class="empty">مفيش سجلات في الشهر ده.</div>';
  } else {
    body.innerHTML = `
      <table class="table">
        <thead><tr><th>اليوم</th><th>حضور</th><th>انصراف</th><th>صافي</th><th>الحالة</th></tr></thead>
        <tbody>
          ${data.rows.map((r) => `
            <tr>
              <td>${esc(r.work_date.slice(8))}/${esc(r.work_date.slice(5, 7))} · ${esc(dayLabel(r.work_date).split('،')[0])}</td>
              <td>${r.check_in || '—'}</td>
              <td>${r.check_out || '—'}</td>
              <td>${fmtHours(r.net_hours)}</td>
              <td>${r.late_minutes ? statusChip('late') : statusChip(r.status)}</td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  }
  $('#monthPicker').onchange = (e) => {
    state.month = e.target.value || monthNow();
    loadHistory();
    const title = $('.card-title h2');
    if (title) title.textContent = `ملخص ${monthLabel(state.month)}`;
  };
}

function viewLeave() {
  const today = new Date().toISOString().slice(0, 10);
  return `
    <div class="card">
      <div class="card-title"><h2>طلب إجازة</h2></div>
      <form id="leaveForm" class="form-grid">
        <label class="field"><span>نوع الإجازة</span>
          <select name="type" required>
            <option value="annual">إجازة سنوية</option>
            <option value="sick">إجازة مرضية</option>
            <option value="unpaid">إجازة بدون راتب</option>
            <option value="emergency">إجازة طارئة</option>
          </select>
        </label>
        <div class="two-col">
          <label class="field"><span>من تاريخ</span><input type="date" name="start_date" required /></label>
          <label class="field"><span>إلى تاريخ</span><input type="date" name="end_date" required /></label>
        </div>
        <label class="field"><span>السبب</span><textarea name="reason" required placeholder="اكتب سبب الإجازة"></textarea></label>
        <button class="btn btn-primary" type="submit">إرسال الطلب</button>
      </form>
    </div>
    <div class="card">
      <div class="card-title"><h2>طلبات الإجازة</h2></div>
      <div id="leaveList"><div class="empty">جاري التحميل…</div></div>
    </div>
    <div class="card">
      <div class="card-title"><h2>طلب تصحيح سجل</h2></div>
      <form id="corrForm" class="form-grid">
        <label class="field"><span>تاريخ العمل</span><input type="date" name="work_date" max="${today}" required /></label>
        <div class="two-col">
          <label class="field"><span>وقت الحضور</span><input type="time" name="check_in_time" /></label>
          <label class="field"><span>وقت الانصراف</span><input type="time" name="check_out_time" /></label>
        </div>
        <label class="field"><span>السبب</span><textarea name="reason" required placeholder="مثال: نسيت أسجل الانصراف"></textarea></label>
        <button class="btn btn-outline" type="submit">إرسال طلب التصحيح</button>
      </form>
    </div>
    <div class="card">
      <div class="card-title"><h2>طلبات التصحيح</h2></div>
      <div id="corrList"><div class="empty">جاري التحميل…</div></div>
    </div>`;
}

async function loadLeave() {
  const [leaves, corrections] = await Promise.all([api('/api/leaves'), api('/api/corrections')]);
  $('#leaveList').innerHTML = leaves.rows.length ? leaves.rows.map((r) => `
    <div class="row-item">
      <div><div class="t1">${esc(r.type_label)}</div><div class="t2">من ${esc(r.start_date)} إلى ${esc(r.end_date)}${r.admin_note ? ` · ${esc(r.admin_note)}` : ''}</div></div>
      ${statusChip(r.status)}
    </div>`).join('') : '<div class="empty">مفيش طلبات إجازة لسه.</div>';

  $('#corrList').innerHTML = corrections.rows.length ? corrections.rows.map((r) => `
    <div class="row-item">
      <div><div class="t1">${esc(r.work_date)}</div><div class="t2">حضور ${esc(r.check_in_time || '—')} · انصراف ${esc(r.check_out_time || '—')}</div></div>
      ${statusChip(r.status)}
    </div>`).join('') : '<div class="empty">مفيش طلبات تصحيح.</div>';

  $('#leaveForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/leaves', { method: 'POST', body: Object.fromEntries(f) });
      toast('تم إرسال طلب الإجازة');
      loadLeave();
    } catch (err) { toast(err.message, 'error'); }
  };
  $('#corrForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      await api('/api/corrections', { method: 'POST', body: f });
      toast('تم إرسال طلب التصحيح');
      loadLeave();
    } catch (err) { toast(err.message, 'error'); }
  };
}

function viewNotifications() {
  return `<div class="card"><div class="card-title"><h2>الإشعارات</h2></div><div id="notifList"><div class="empty">جاري التحميل…</div></div></div>`;
}

async function loadNotifications() {
  const data = await api('/api/notifications');
  $('#notifList').innerHTML = data.rows.length ? data.rows.map((n) => `
    <div class="row-item" style="align-items:flex-start">
      <div><div class="t1">${esc(n.title)}</div><div class="t2">${esc(n.body || '')}</div></div>
      ${n.is_read ? '' : '<span class="pill"><span class="dot"></span>جديد</span>'}
    </div>`).join('') : '<div class="empty">مفيش إشعارات.</div>';
  await api('/api/notifications/read', { method: 'POST' });
  state.notifUnread = 0;
  const nav = $('#nav');
  if (nav) nav.innerHTML = navHtml();
}

function viewProfile() {
  const u = state.me;
  return `
    <div class="card">
      <div class="card-title"><h2>الملف الشخصي</h2><span class="sub">${esc(roleLabel(u.role))}</span></div>
      <div class="emp-item" style="border:none;padding-top:0">
        <div class="avatar" style="width:52px;height:52px;font-size:20px">${esc(u.name.trim().charAt(0))}</div>
        <div class="grow">
          <div class="t1" style="font-size:16px">${esc(u.name)}</div>
          <div class="t2">${esc(u.job_title || 'موظف')} · ${esc(u.department || '—')}</div>
        </div>
      </div>
      <div class="row-item"><span class="t2">كود الموظف</span><b>${esc(u.employee_code || '—')}</b></div>
      <div class="row-item"><span class="t2">اسم المستخدم</span><b>${esc(u.username)}</b></div>
      <div class="row-item"><span class="t2">البريد</span><b>${esc(u.email || '—')}</b></div>
      <div class="row-item"><span class="t2">الموبايل</span><b>${esc(u.phone || '—')}</b></div>
      <div class="row-item"><span class="t2">الدور</span><b>${esc(roleLabel(u.role))}</b></div>
    </div>
    <div class="card">
      <div class="card-title"><h2>تغيير كلمة المرور</h2></div>
      <form id="pwForm" class="form-grid">
        <label class="field"><span>كلمة المرور الحالية</span><input type="password" name="current_password" required /></label>
        <label class="field"><span>كلمة المرور الجديدة</span><input type="password" name="new_password" minlength="8" required /></label>
        <button class="btn btn-outline" type="submit">حفظ</button>
      </form>
    </div>
    <button class="btn btn-ghost" id="logoutBtn" style="margin-bottom:20px">تسجيل الخروج</button>
    <p class="made" style="text-align:center">Made with <span class="heart">❤</span> by BeConnected</p>`;
}

function loadProfile() {
  $('#pwForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/change-password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      toast('تم تغيير كلمة المرور');
      e.target.reset();
    } catch (err) { toast(err.message, 'error'); }
  };
  $('#logoutBtn').onclick = logout;
}

/* ---------------- admin ---------------- */
function adminTabList() {
  const tabs = [];
  if (can('admin.employees.manage')) tabs.push(['employees', 'الموظفون']);
  if (can('admin.requests.review')) tabs.push(['requests', 'الطلبات']);
  if (canAny(['admin.records.view_all', 'admin.overtime.approve'])) tabs.push(['records', 'السجلات']);
  if (canAny(['admin.records.view_all', 'admin.location.manage'])) tabs.push(['location', 'الموقع']);
  if (can('admin.permissions.manage')) tabs.push(['permissions', 'الصلاحيات']);
  return tabs;
}

function viewAdmin() {
  const tabs = adminTabList();
  if (!tabs.length) return '<div class="card"><div class="empty">مالكش صلاحيات إدارية.</div></div>';
  if (!tabs.some(([k]) => k === state.adminTab)) state.adminTab = tabs[0][0];
  return `
    <div class="card">
      <div class="card-title"><h2>لوحة الإدارة</h2><span class="sub">أدمن</span></div>
      <div class="tabs" id="adminTabs">
        ${tabs.map(([k, label]) => `<button data-atab="${k}" class="${state.adminTab === k ? 'active' : ''}">${label}</button>`).join('')}
      </div>
      <div id="adminBody"><div class="empty">جاري التحميل…</div></div>
    </div>`;
}

async function loadAdmin() {
  document.querySelectorAll('#adminTabs button').forEach((b) => {
    b.onclick = () => { state.adminTab = b.dataset.atab; render(); };
  });
  const body = $('#adminBody');
  if (state.adminTab === 'employees') return adminEmployees(body);
  if (state.adminTab === 'requests') return adminRequests(body);
  if (state.adminTab === 'location') return adminLocation(body);
  if (state.adminTab === 'permissions') return adminPermissions(body);
  return adminRecords(body);
}

async function adminEmployees(body) {
  const data = await api('/api/admin/employees');
  const employees = data.rows.filter((u) => u.role !== 'admin');
  const admins = data.rows.filter((u) => u.role === 'admin');
  body.innerHTML = `
    <details class="card" style="box-shadow:none;border:1px dashed var(--line);margin:0 0 12px;padding:12px">
      <summary style="font-weight:800;font-size:14px;cursor:pointer">+ إضافة حساب جديد</summary>
      <form id="addEmpForm" class="form-grid" style="margin-top:12px">
        <label class="field"><span>الاسم</span><input name="name" required /></label>
        <div class="two-col">
          <label class="field"><span>اسم المستخدم</span><input name="username" required placeholder="ahmed" /></label>
          <label class="field"><span>كلمة المرور</span><input name="password" required minlength="8" /></label>
        </div>
        <div class="two-col">
          <label class="field"><span>كود الموظف</span><input name="employee_code" placeholder="EMP-1026" /></label>
          <label class="field"><span>المسمى الوظيفي</span><input name="job_title" /></label>
        </div>
        <div class="two-col">
          <label class="field"><span>القسم</span><input name="department" /></label>
          <label class="field"><span>الدور</span>
            <select name="role">
              <option value="employee">موظف</option>
              <option value="supervisor">مشرف</option>
              <option value="admin">أدمن</option>
            </select>
          </label>
        </div>
        <button class="btn btn-primary" type="submit">إنشاء الحساب</button>
      </form>
    </details>
    <div class="section-label">الموظفون (${employees.length})</div>
    <div id="empList">
      ${employees.map((u) => `
        <div class="emp-item">
          <div class="emp-top">
            <div class="avatar">${esc(u.name.trim().charAt(0))}</div>
            <div class="grow">
              <div class="t1">${esc(u.name)} ${u.active ? '' : '<span class="pill red"><span class="dot"></span>موقوف</span>'}</div>
              <div class="t2">${esc(u.employee_code || '—')} · ${esc(u.job_title || '—')} · ${esc(u.username)}</div>
            </div>
          </div>
          <div class="btn-row emp-actions">
            <select data-role="${u.id}" class="btn btn-ghost btn-sm" style="padding:7px 8px">
              <option value="employee" ${u.role === 'employee' ? 'selected' : ''}>موظف</option>
              <option value="supervisor" ${u.role === 'supervisor' ? 'selected' : ''}>مشرف</option>
              <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>أدمن</option>
            </select>
            <button class="btn btn-ghost btn-sm" data-toggle="${u.id}" data-active="${u.active ? 1 : 0}">${u.active ? 'إيقاف' : 'تفعيل'}</button>
            <button class="btn btn-ghost btn-sm" data-reset="${u.id}">كلمة المرور</button>
            <button class="btn btn-ghost btn-sm" data-del="${u.id}">حذف</button>
          </div>
        </div>`).join('') || '<div class="empty">مفيش موظفين.</div>'}
    </div>
    <div class="section-label">حسابات إدارية (${admins.length})</div>
    ${admins.map((u) => `<div class="emp-item"><div class="emp-top"><div class="avatar">${esc(u.name.trim().charAt(0))}</div>
      <div class="grow"><div class="t1">${esc(u.name)}</div><div class="t2">${esc(u.username)} · ${esc(roleLabel(u.role))}</div></div></div></div>`).join('')}
  `;

  $('#addEmpForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/employees', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      toast('تم إنشاء الحساب');
      adminEmployees(body);
    } catch (err) { toast(err.message, 'error'); }
  };

  body.querySelectorAll('[data-toggle]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api(`/api/admin/employees/${b.dataset.toggle}`, { method: 'PATCH', body: { active: b.dataset.active !== '1' } });
        adminEmployees(body);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
  body.querySelectorAll('[data-role]').forEach((sel) => {
    sel.onchange = async () => {
      try {
        await api(`/api/admin/employees/${sel.dataset.role}`, { method: 'PATCH', body: { role: sel.value } });
        toast('تم تغيير لافتة الدور');
        adminEmployees(body);
      } catch (err) { toast(err.message, 'error'); adminEmployees(body); }
    };
  });
  body.querySelectorAll('[data-reset]').forEach((b) => {
    b.onclick = async () => {
      const pw = prompt('كلمة مرور جديدة (٨ حروف على الأقل):');
      if (!pw) return;
      try {
        await api(`/api/admin/employees/${b.dataset.reset}`, { method: 'PATCH', body: { password: pw } });
        toast('تم تغيير كلمة المرور');
      } catch (err) { toast(err.message, 'error'); }
    };
  });
  body.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('حذف الموظف نهائيًا مع كل سجلاته؟')) return;
      try {
        await api(`/api/admin/employees/${b.dataset.del}`, { method: 'DELETE' });
        toast('تم الحذف');
        adminEmployees(body);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function adminRequests(body) {
  const data = await api('/api/admin/requests');
  const pendingLeaves = data.leaves.filter((r) => r.status === 'pending');
  const pendingCorr = data.corrections.filter((r) => r.status === 'pending');
  const review = (kind, r) => `
    <div class="req-card">
      <div class="head"><span class="who">${esc(r.employee_name)}</span>${statusChip(r.status)}</div>
      <div class="meta">${kind === 'leave' ? `${esc(r.type_label)} · من ${esc(r.start_date)} إلى ${esc(r.end_date)}` : `تصحيح يوم ${esc(r.work_date)} · حضور ${esc(r.check_in_time || '—')} · انصراف ${esc(r.check_out_time || '—')}`}</div>
      <div class="reason">${esc(r.reason || '')}</div>
      ${r.status === 'pending' ? `
        <div class="inline-note">
          <input placeholder="ملاحظة (اختياري)" data-note="${kind}-${r.id}" />
        </div>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn btn-primary btn-sm" data-review="${kind}-${r.id}-approve">موافقة</button>
          <button class="btn btn-danger btn-sm" data-review="${kind}-${r.id}-reject">رفض</button>
        </div>` : (r.admin_note ? `<div class="meta">ملاحظة: ${esc(r.admin_note)}</div>` : '')}
    </div>`;

  body.innerHTML = `
    <div class="section-label">طلبات إجازة (${pendingLeaves.length} معلّق)</div>
    ${data.leaves.slice(0, 12).map((r) => review('leave', r)).join('') || '<div class="empty">مفيش طلبات.</div>'}
    <div class="section-label">طلبات تصحيح (${pendingCorr.length} معلّق)</div>
    ${data.corrections.slice(0, 12).map((r) => review('correction', r)).join('') || '<div class="empty">مفيش طلبات.</div>'}
  `;

  body.querySelectorAll('[data-review]').forEach((b) => {
    b.onclick = async () => {
      const [kind, id, action] = b.dataset.review.split('-');
      const noteEl = body.querySelector(`[data-note="${kind}-${id}"]`);
      const note = noteEl ? noteEl.value : '';
      try {
        await api(`/api/admin/requests/${kind}/${id}`, { method: 'POST', body: { action, note } });
        toast(action === 'approve' ? 'تمت الموافقة' : 'تم الرفض');
        adminRequests(body);
        refreshBadge();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function adminRecords(body) {
  const emps = await api('/api/admin/employees');
  const list = emps.rows.filter((u) => u.role === 'employee');
  if (!state.adminEmployeeId && list.length) state.adminEmployeeId = list[0].id;
  body.innerHTML = `
    <div class="two-col" style="margin-bottom:12px">
      <label class="field" style="margin:0"><span>الموظف</span>
        <select id="adminEmpSelect">
          ${list.map((u) => `<option value="${u.id}" ${u.id === state.adminEmployeeId ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
        </select>
      </label>
      <label class="field" style="margin:0"><span>الشهر</span>
        <input type="month" id="adminMonthPicker" value="${state.adminMonth}" />
      </label>
    </div>
    <div id="adminRecordsBody"><div class="empty">جاري التحميل…</div></div>`;

  $('#adminEmpSelect').onchange = (e) => { state.adminEmployeeId = Number(e.target.value); loadAdminRecords(); };
  $('#adminMonthPicker').onchange = (e) => { state.adminMonth = e.target.value; loadAdminRecords(); };
  await loadAdminRecords();
}

async function loadAdminRecords() {
  const box = $('#adminRecordsBody');
  if (!box) return;
  if (!state.adminEmployeeId) { box.innerHTML = '<div class="empty">مفيش موظفين.</div>'; return; }
  const data = await api(`/api/admin/history?user_id=${state.adminEmployeeId}&month=${state.adminMonth}`);
  box.innerHTML = `
    ${summaryHtml(data.summary)}
    <div style="height:12px"></div>
    ${data.rows.length ? `<table class="table">
      <thead><tr><th>اليوم</th><th>حضور</th><th>انصراف</th><th>صافي</th><th>إضافي</th></tr></thead>
      <tbody>
        ${data.rows.map((r) => `
          <tr>
            <td>${esc(r.work_date.slice(5))}</td>
            <td>${r.check_in || '—'}</td>
            <td>${r.check_out || '—'}</td>
            <td>${fmtHours(r.net_hours)}</td>
            <td>${r.overtime_minutes > 0
              ? `<button class="btn btn-sm ${r.overtime_approved ? 'btn-primary' : 'btn-ghost'}" data-ot="${r.id}" data-approved="${r.overtime_approved ? 1 : 0}">${r.overtime_approved ? 'معتمد' : 'اعتماد'}</button>`
              : '—'}</td>
          </tr>`).join('')}
      </tbody></table>` : '<div class="empty">مفيش سجلات الشهر ده.</div>'}`;

  box.querySelectorAll('[data-ot]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api(`/api/admin/attendance/${b.dataset.ot}/overtime`, { method: 'POST', body: { approved: b.dataset.approved !== '1' } });
        loadAdminRecords();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function adminPermissions(body) {
  const data = await api('/api/admin/permissions');
  const byScope = (scope) => data.catalog.filter((p) => p.scope === scope);
  body.innerHTML = `
    <p class="geo-note" style="text-align:right;margin:0 0 10px">
      علّم ✔ عند الصلاحية اللي عايز تفعّلها للحساب. التغيير بيتحفظ فورًا وبيسري على السيرفر.
    </p>
    ${data.users.map((u) => `
      <div class="req-card">
        <div class="head">
          <span class="who">${esc(u.name)}</span>
          <span class="pill ${u.role === 'admin' ? '' : 'grey'}"><span class="dot"></span>${u.role === 'admin' ? 'أدمن' : 'موظف'}</span>
        </div>
        <div class="meta">${esc(u.username)} · ${esc(roleLabel(u.role))}${u.active ? '' : ' · موقوف'}</div>
        <div style="margin-top:8px">
          <div class="section-label" style="margin:4px 0 2px">صلاحيات التشغيل</div>
          ${byScope('employee').map((p) => `
            <label class="perm-row">
              <input type="checkbox" data-perm="${u.id}|${p.key}" ${u.permissions.includes(p.key) ? 'checked' : ''} />
              <span>
                <span class="perm-label">${esc(p.label)}</span>
                <span class="perm-desc">${esc(p.description || '')}</span>
              </span>
            </label>`).join('')}
          <div class="section-label" style="margin:12px 0 2px">صلاحيات الإدارة</div>
          ${byScope('admin').map((p) => `
            <label class="perm-row">
              <input type="checkbox" data-perm="${u.id}|${p.key}" ${u.permissions.includes(p.key) ? 'checked' : ''} />
              <span>
                <span class="perm-label">${esc(p.label)}</span>
                <span class="perm-desc">${esc(p.description || '')}</span>
              </span>
            </label>`).join('')}
        </div>
      </div>`).join('')}`;

  body.querySelectorAll('[data-perm]').forEach((box) => {
    box.onchange = async () => {
      const [userId, key] = box.dataset.perm.split('|');
      try {
        await api('/api/admin/permissions', { method: 'POST', body: { user_id: Number(userId), key, granted: box.checked } });
        toast(box.checked ? 'تم تفعيل الصلاحية' : 'تم سحب الصلاحية');
      } catch (err) {
        box.checked = !box.checked;
        toast(err.message, 'error');
      }
    };
  });
}

/* ---------------- تتبّع الموقع أثناء الحضور ---------------- */
const track = { active: false, watchId: null, timer: null, last: null, lastSentAt: 0, denied: false, sending: false, offline: false, queue: [] };

try {
  const savedQueue = JSON.parse(localStorage.getItem('wa_ping_queue') || '[]');
  if (Array.isArray(savedQueue)) track.queue = savedQueue;
} catch (e) { /* ignore */ }

function metersBetween(a, b) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

function saveQueue() {
  try { localStorage.setItem('wa_ping_queue', JSON.stringify(track.queue)); } catch (e) { /* ignore */ }
}

function queuePing(pos) {
  track.queue.push({ lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, recorded_at: new Date().toISOString() });
  if (track.queue.length > 240) track.queue.shift();
  saveQueue();
  track.offline = true;
  renderTrackBanner();
}

async function flushQueue() {
  if (!track.queue.length) return;
  const pending = track.queue.slice(0, 60);
  for (const item of pending) {
    try {
      await api('/api/location/ping', {
        method: 'POST',
        body: { lat: item.lat, lng: item.lng, accuracy: item.accuracy, recorded_at: item.recorded_at },
      });
      track.queue.shift();
    } catch (err) {
      if (/مسجّل انصراف|مش مسجّل حضور|صلاحية/.test(err.message)) stopTracking();
      break;
    }
  }
  saveQueue();
  if (!track.queue.length) {
    track.offline = false;
    renderTrackBanner();
  }
}

function trackBannerHtml() {
  if (!can('attendance.location_track')) return '';
  if (track.denied) {
    return `<div class="card" style="border-right:4px solid #b45309;padding:12px 14px;margin-bottom:12px">
      <b style="font-size:13.5px">تتبّع الموقع متوقف</b>
      <div class="geo-note" style="margin-top:6px">المتصفح رفض إذن الموقع. عشان التتبّع يشتغل: من إعدادات الموقع في المتصفح اختار «السماح بالموقع»، وبعدين اعمل تحديث للصفحة.</div>
    </div>`;
  }
  if (!track.active) {
    return `<div class="card" style="padding:12px 14px;margin-bottom:12px"><div class="geo-note">تتبّع الموقع بيبدأ لوحده بعد تسجيل الحضور، وبيقف مع تسجيل الانصراف.</div></div>`;
  }
  if (track.offline) {
    return `<div class="card" style="border-right:4px solid #b45309;padding:12px 14px;margin-bottom:12px">
      <b style="font-size:13.5px">غير متصل — ${track.queue.length} قراءة في الانتظار</b>
      <div class="geo-note" style="margin-top:6px">النت واقف أو السيرفر مش متاح. القراءات محفوظة على جهازك وهتتبعت لوحدها أول ما الاتصال يرجع.</div>
    </div>`;
  }
  return `<div class="card" style="border-right:4px solid #0f766e;padding:12px 14px;margin-bottom:12px">
    <b style="font-size:13.5px">تتبّع الموقع شغّال</b>
    <div class="geo-note" style="margin-top:6px">بيبعت موقعك كل ٣٠ ثانية، وكمان لما تتحرك مسافة محسوسة. التتبّع بيشتغل بس طول ما الصفحة مفتوحة وقدّامك — لو قفلت التاب أو خرجت من التطبيق أو الشاشة اتقفلت، المتصفح بيوقف الإرسال.</div>
  </div>`;
}

function renderTrackBanner() {
  const el = $('#trackBanner');
  if (el) el.innerHTML = trackBannerHtml();
}

async function sendPing(pos) {
  if (track.sending) return;
  if (!navigator.onLine) { queuePing(pos); return; }
  track.sending = true;
  try {
    if (track.queue.length) await flushQueue();
    const res = await api('/api/location/ping', { method: 'POST', body: { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy } });
    track.lastSentAt = Date.now();
    track.offline = false;
    if (res.in_range === false) toast(`انت خارج نطاق العمل (${res.distance_m} متر)`, 'error');
  } catch (err) {
    if (/مسجّل انصراف|مش مسجّل حضور|صلاحية/.test(err.message)) stopTracking();
    else queuePing(pos);
  } finally {
    track.sending = false;
  }
}

function onTrackPosition(pos) {
  const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
  const moved = track.last ? metersBetween(track.last, p) : Infinity;
  track.last = p;
  const due = Date.now() - track.lastSentAt > 29000;
  if (moved > 25 || due) sendPing(p);
}

function onTrackError(err) {
  if (err && err.code === 1) {
    stopTracking();
    track.denied = true;
    renderTrackBanner();
    toast('المتصفح رفض إذن الموقع، التتبّع وقف', 'error');
  }
}

function startTracking() {
  if (track.active || !can('attendance.location_track') || !navigator.geolocation) return;
  track.active = true;
  track.denied = false;
  track.watchId = navigator.geolocation.watchPosition(onTrackPosition, onTrackError, { enableHighAccuracy: true, maximumAge: 15000, timeout: 25000 });
  track.timer = setInterval(() => { if (track.last) sendPing(track.last); }, 30000);
  renderTrackBanner();
}

function stopTracking() {
  if (track.watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(track.watchId);
  clearInterval(track.timer);
  track.watchId = null;
  track.timer = null;
  track.active = false;
  track.last = null;
  track.lastSentAt = 0;
  renderTrackBanner();
}

async function syncTracking() {
  try {
    const st = await api('/api/location/status');
    if (st.can_track && st.tracking_active) startTracking();
    else stopTracking();
  } catch (e) { /* ignore */ }
}

/* ---------------- لوحة الموقع (أدمن) ---------------- */
function agoLabel(seconds) {
  if (seconds == null) return '—';
  if (seconds < 60) return `قبل ${seconds} ثانية`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `قبل ${m} دقيقة`;
  return `قبل ${Math.round(m / 60)} ساعة`;
}

async function adminLocation(body) {
  const data = await api('/api/admin/location');
  const areas = can('admin.location.manage') ? await api('/api/admin/work-areas').catch(() => null) : null;

  const rowsHtml = data.rows.length ? data.rows.map((r) => {
    const status = r.offline
      ? '<span class="pill amber"><span class="dot"></span>انقطع الاتصال</span>'
      : (!r.area
        ? '<span class="pill grey"><span class="dot"></span>من غير نطاق</span>'
        : (r.out_of_range ? '<span class="pill amber"><span class="dot"></span>خارج النطاق</span>' : '<span class="pill"><span class="dot"></span>داخل النطاق</span>'));
    const last = r.last;
    return `<div class="card" style="box-shadow:none;border:1px solid var(--line);margin:0 0 10px;padding:12px 14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div>
          <div style="font-weight:800;font-size:14px">${esc(r.name)}</div>
          <div class="sub" style="font-size:11.5px">${esc(r.employee_code || '')} · حضور ${esc(r.check_in)}</div>
        </div>
        ${status}
      </div>
      <div class="geo-note" style="margin-top:8px">
        ${last
          ? `${r.offline ? 'آخر موقع معروف — ' : ''}آخر تحديث ${agoLabel(last.seconds_ago)}${last.distance_m != null ? ` · بعيد عن المركز ${last.distance_m} متر` : ''}${last.accuracy ? ` · دقة ±${Math.round(last.accuracy)} م` : ''}`
          : 'مفيش قراءات موقع لسه — التتبّع بيبدأ من موبايل الموظف وهو فاتح الصفحة.'}
      </div>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        ${last ? `<a class="btn btn-outline" style="flex:1;text-align:center;text-decoration:none" href="${last.map_url}" target="_blank" rel="noopener">افتح على الخريطة</a>` : ''}
        <button class="btn btn-outline" style="flex:1" data-trail="${r.attendance_id}">سكة الحركة (${r.ping_count})</button>
      </div>
      <div id="trail-${r.attendance_id}"></div>
    </div>`;
  }).join('') : '<div class="empty">محدش مسجّل حضور دلوقتي.</div>';

  const areaForm = areas ? `
    <details class="card" style="box-shadow:none;border:1px dashed var(--line);margin:12px 0 0;padding:12px">
      <summary style="font-weight:800;font-size:14px;cursor:pointer">نطاق العمل (${areas.default_area ? `${areas.default_area.radius_m} متر` : 'مش متحدد'})</summary>
      <form id="areaForm" class="form-grid" style="margin-top:12px">
        <label class="field"><span>لمين؟</span>
          <select name="user_id">
            <option value="">النطاق الافتراضي لكل الموظفين</option>
            ${areas.users.filter((u) => u.active).map((u) => `<option value="${u.id}">${esc(u.name)}${u.override ? ' (مخصص)' : ''}</option>`).join('')}
          </select>
        </label>
        <div style="display:flex;gap:8px">
          <label class="field" style="flex:1"><span>خط العرض</span><input name="lat" inputmode="decimal" value="${areas.default_area ? areas.default_area.lat : ''}" required /></label>
          <label class="field" style="flex:1"><span>خط الطول</span><input name="lng" inputmode="decimal" value="${areas.default_area ? areas.default_area.lng : ''}" required /></label>
        </div>
        <label class="field"><span>نصف القطر (متر)</span><input name="radius_m" inputmode="numeric" value="${areas.default_area ? areas.default_area.radius_m : areas.default_radius}" required /></label>
        <button type="button" class="btn btn-outline" id="useMyLocation">استخدم موقعي الحالي</button>
        <button type="submit" class="btn btn-primary">حفظ النطاق</button>
      </form>
      <div class="geo-note" style="margin-top:8px">لما الموظف يخرج بره النطاق، الأدمن بيوصله إشعار جوه التطبيق بعد فترة سماح دقيقة تقريبًا عشان قراءة GPS واحدة مش دقيقة متعملش إنذار كاذب.</div>
    </details>` : '';

  body.innerHTML = `
    <div class="card-title" style="margin-bottom:8px"><h2 style="font-size:15px">مين حاضر دلوقتي</h2><span class="sub">${data.rows.length}</span></div>
    ${rowsHtml}
    ${areaForm}`;

  body.querySelectorAll('[data-trail]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.trail;
      const box = document.getElementById(`trail-${id}`);
      if (box.dataset.open === '1') { box.innerHTML = ''; box.dataset.open = '0'; return; }
      box.innerHTML = '<div class="empty">جاري التحميل…</div>';
      try {
        const trail = await api(`/api/admin/location/${id}`);
        box.dataset.open = '1';
        if (!trail.pings.length) { box.innerHTML = '<div class="empty">مفيش قراءات لسه.</div>'; return; }
        const items = trail.pings.slice(-60).map((p) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--line)">
          <span style="font-size:12px">${new Date(p.recorded_at).toLocaleTimeString('en-GB', { timeZone: TZ, hour12: false })}</span>
          <span style="font-size:12px">${p.distance_m == null ? '—' : `${p.distance_m} م`}${p.in_range === 0 ? ' · خارج' : ''}</span>
          <a href="${p.map_url}" target="_blank" rel="noopener" style="font-size:12px">خريطة</a>
        </div>`).join('');
        box.innerHTML = `<div style="margin-top:10px">${items}</div>`;
      } catch (err) {
        box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      }
    };
  });

  const form = $('#areaForm');
  if (form) {
    $('#useMyLocation').onclick = async () => {
      try {
        const geo = await getPosition();
        form.lat.value = geo.lat;
        form.lng.value = geo.lng;
        toast('تم جلب موقعك الحالي');
      } catch (err) { toast(err.message, 'error'); }
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        user_id: fd.get('user_id') || null,
        lat: Number(fd.get('lat')),
        lng: Number(fd.get('lng')),
        radius_m: Number(fd.get('radius_m')),
      };
      try {
        await api('/api/admin/work-areas', { method: 'POST', body: payload });
        toast('تم حفظ النطاق');
        render();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

/* ---------------- router ---------------- */
const VIEWS = {
  today: viewToday, history: viewHistory, leave: viewLeave,
  notifications: viewNotifications, profile: viewProfile, admin: viewAdmin,
};
const LOADERS = {
  today: loadToday, history: loadHistory, leave: loadLeave,
  notifications: loadNotifications, profile: loadProfile, admin: loadAdmin,
};

async function render() {
  clearInterval(state.clockTimer);
  const view = $('#view');
  view.innerHTML = VIEWS[state.tab]();
  $('#nav').innerHTML = navHtml();
  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.onclick = () => { state.tab = b.dataset.tab; render(); };
  });
  $('#topDate').textContent = dayLabel(new Date().toISOString().slice(0, 10));
  $('#userName').textContent = state.me.name;
  $('#avatar').textContent = state.me.name.trim().charAt(0);
  $('#greeting').textContent = state.me.role === 'admin' ? 'أهلاً يا مدير' : (state.me.role === 'supervisor' ? 'أهلاً يا مشرف' : 'أهلاً بيك');
  if (state.tab === 'today') startClock();
  try {
    await LOADERS[state.tab]();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function startClock() {
  const timeEl = $('#clockTime');
  const dateEl = $('#clockDate');
  const tick = () => {
    const now = new Date();
    timeEl.textContent = now.toLocaleTimeString('en-GB', { timeZone: TZ, hour12: false });
    dateEl.textContent = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ,
    }).format(now);
  };
  tick();
  state.clockTimer = setInterval(tick, 1000);
}

async function refreshBadge() {
  try {
    const data = await api('/api/notifications');
    state.notifUnread = data.unread;
    $('#nav').innerHTML = navHtml();
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.onclick = () => { state.tab = b.dataset.tab; render(); };
    });
  } catch (e) { /* ignore */ }
}

/* ---------------- boot ---------------- */
function showLogin() {
  clearInterval(state.clockTimer);
  state.me = null;
  $('#appView').classList.add('hidden');
  $('#authView').classList.remove('hidden');
}

async function showApp(user) {
  state.me = user;
  $('#authView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  state.me = user;
  state.tab = canAny(['admin.employees.manage', 'admin.records.view_all', 'admin.requests.review', 'admin.permissions.manage', 'admin.overtime.approve'])
    ? 'admin' : 'today';
  await render();
  refreshBadge();
  clearInterval(state.badgeTimer);
  state.badgeTimer = setInterval(refreshBadge, 30000);
}

function bindLogin() {
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#loginBtn');
    btn.disabled = true;
    try {
      const data = await api('/api/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      e.target.reset();
      await showApp(data.user);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  };
}

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  showLogin();
}

window.addEventListener('online', () => { flushQueue().catch(() => {}); });
window.addEventListener('offline', () => { track.offline = true; renderTrackBanner(); });

/* ---------------- PWA ---------------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* مش مشكلة لو فشل */ });
  });
}

(async function boot() {
  bindLogin();
  try {
    const data = await api('/api/me');
    await showApp(data.user);
  } catch (e) {
    showLogin();
  }
})();
