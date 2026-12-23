'use strict';

const TZ = 'Africa/Cairo';
const state = {
  me: null, tab: 'today', month: monthNow(), notifUnread: 0,
  adminTab: 'employees', adminEmployeeId: null, adminMonth: monthNow(),
  auditGroup: 'all', auditQ: '', auditPage: 0,
  clockTimer: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');

/** تاريخ اليوم بصيغة YYYY-MM-DD في توقيت التطبيق (مش UTC) */
function dayKeyToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function monthNow() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(new Date());
  return p.slice(0, 7);
}

function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 2)));
}

function dayLabel(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' })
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

const API_TIMEOUT_MS = 20000;
// كل شاشة ليها تحكم إلغاء: أي طلب من شاشة قديمة بيتلغي أول ما ننتقل لشاشة تانية
let screenAbort = null;

async function api(path, options = {}) {
  // كل طلب له سقف زمني: لو السيرفر أو الشبكة ما ردّوش، بنرجّع خطأ بدل ما الشاشة تعلّق
  const { timeoutMs = API_TIMEOUT_MS, ...opts } = options;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let byScreen = false;
  if (screenAbort && !opts.signal) {
    if (screenAbort.signal.aborted) { byScreen = true; ctrl.abort(); }
    else screenAbort.signal.addEventListener('abort', () => { byScreen = true; ctrl.abort(); }, { once: true });
  }
  let res;
  try {
    res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', 'X-Lang': (window.I18N ? I18N.getLang() : 'ar') },
      credentials: 'same-origin',
      ...opts,
      signal: ctrl.signal,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      if (byScreen) throw new Error('aborted');
      throw new Error(t("السيرفر ما ردّش في الوقت المناسب. جرّب تاني."));
    }
    throw new Error(t("مفيش اتصال بالسيرفر. اتأكد من النت وجرّب تاني."));
  } finally {
    clearTimeout(timer);
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }
  if (res.status === 401) { showLogin(); throw new Error(data.error || t("الجلسة منتهية")); }
  if (res.status === 403 && data.code === 'must_change_password') {
    if (state.me) state.me.must_change_password = true;
    throw new Error(data.error || t("لازم تغيّر كلمة المرور الأول."));
  }
  if (!res.ok) throw new Error(data.error || t("حصل خطأ، جرّب تاني."));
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
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};

// بادج الحضور الحالي: أونلاين للي مسجّل حضور ولسه ما سجّلش انصراف
function onlineBadge(online) {
  return online
    ? `<span class="pill online"><span class="dot"></span>${t("أونلاين")}</span>`
    : `<span class="pill grey"><span class="dot"></span>${t("أوفلاين")}</span>`;
}

// أي وقت بيتعرض للمستخدم بصيغة ١٢ ساعة: 18:11 → 6:11 PM
function fmt12(value) {
  if (!value) return '—';
  const s = String(value).trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return s;
  const h = Number(m[1]);
  const suffix = h < 12 ? 'AM' : 'PM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `\u2066${hh}:${m[2]} ${suffix}\u2069`;
}

function can(key) {
  return !!(state.me && state.me.permissions && state.me.permissions.includes(key));
}
function canAny(keys) { return keys.some(can); }

function navHtml() {
  const items = [];
  if (canAny(['attendance.check_in', 'attendance.check_out'])) items.push(['today', t("اليوم"), ICONS.today]);
  if (can('attendance.history_own')) items.push(['history', t("السجل"), ICONS.history]);
  if (canAny(['leave.submit', 'correction.submit'])) items.push(['leave', t("الإجازات"), ICONS.leave]);
  items.push(['notifications', t("الإشعارات"), ICONS.bell]);
  items.push(['profile', t("الملف"), ICONS.user]);
  items.push(['settings', t("الإعدادات"), ICONS.settings]);
  if (canAny(['admin.employees.manage', 'admin.records.view_all', 'admin.requests.review', 'admin.permissions.manage', 'admin.overtime.approve'])) items.push(['admin', t("الإدارة"), ICONS.admin]);
  const brand = `<div class="nav-brand"><span class="brand-logo">bc</span>
      <span class="nav-brand-text"><b>${t("الحضور")}</b><span>Workforce</span></span></div>`;
  return brand + items.map(([key, label, icon]) => `
    <button class="nav-btn ${state.tab === key ? 'active' : ''}" data-tab="${key}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>
      <span>${label}</span>
      ${key === 'notifications' && state.notifUnread ? `<span class="nav-badge">${state.notifUnread}</span>` : ''}
    </button>`).join('');
}

function roleLabel(role) {
  const map = { admin: t("أدمن"), supervisor: t("مشرف"), employee: t("موظف") };
  return map[role] || role;
}

function statusChip(status) {
  const map = {
    present: [t("حاضر"), ''],
    open: [t("مسجّل حضور"), 'blue'],
    absent: [t("غايب"), 'red'],
    pending: [t("قيد المراجعة"), 'amber'],
    approved: [t("معتمد"), ''],
    rejected: [t("مرفوض"), 'red'],
    late: [t("متأخر"), 'amber'],
  };
  const [label, cls] = map[status] || [status, 'grey'];
  return `<span class="pill ${cls}"><span class="dot"></span>${esc(label)}</span>`;
}

function summaryHtml(s) {
  return `
    <div class="summary-grid">
      <div class="sum-item"><div class="v">${s.present_days}</div><div class="k">${t("حاضر")}</div></div>
      <div class="sum-item red"><div class="v">${s.absent_days}</div><div class="k">${t("غائب")}</div></div>
      <div class="sum-item blue"><div class="v">${s.leave_days}</div><div class="k">${t("في إجازة")}</div></div>
      <div class="sum-item amber"><div class="v">${s.late_days}</div><div class="k">${t("متأخر")}</div></div>
      <div class="sum-item"><div class="v">${fmtHours(s.net_hours)}</div><div class="k">${t("صافي العمل")}</div></div>
      <div class="sum-item"><div class="v">${fmtHours(s.overtime_approved_hours)}</div><div class="k">${t("عمل إضافي معتمد")}</div></div>
    </div>`;
}

/* ---------------- views ---------------- */
function viewToday() {
  return `
    <div id="trackBanner"></div>
    <div class="card clock-card">
      <div class="clock-time" id="clockTime">--:--:--</div>
      <div class="clock-date" id="clockDate">—</div>
      <div class="clock-status" id="clockStatus"><span class="pill grey"><span class="dot"></span>${t("جاري التحميل…")}</span></div>
    </div>
    <div class="card">
      <div class="actions">
        <button class="btn btn-primary" id="checkInBtn" disabled>${t("تسجيل الحضور")}</button>
        <button class="btn btn-outline" id="checkOutBtn" disabled>${t("تسجيل الانصراف")}</button>
      </div>
      <p class="geo-note" id="geoNote">${t("اللوكيشن بيتسجل مع الحضور والانصراف بس.")}</p>
      <p class="geo-note" id="schedNote"></p>
      <div id="trialBanner"></div>
    </div>
    <div class="card">
      <div class="card-title"><h2>${t("ملخص الشهر")}</h2><span class="sub" id="summaryMonth">${monthLabel(monthNow())}</span></div>
      <div id="summaryBody"><div class="empty">${t("جاري التحميل…")}</div></div>
    </div>`;
}

async function loadToday() {
  const inBtn = $('#checkInBtn');
  const outBtn = $('#checkOutBtn');
  try {
    const [today, hist] = await Promise.all([api('/api/today'), api(`/api/history?month=${monthNow()}`)]);
    $('#summaryBody').innerHTML = summaryHtml(hist.summary);

    const rec = today.record;
    const statusEl = $('#clockStatus');
    if (today.on_leave && !rec) statusEl.innerHTML = `<span class="pill blue"><span class="dot"></span>${t("في إجازة معتمدة النهارده")}</span>`;
    else if (rec && rec.check_out) statusEl.innerHTML = `<span class="pill grey"><span class="dot"></span>${t("تم تسجيل الانصراف ")}${rec.check_out}</span>`;
    else if (rec && rec.check_in) statusEl.innerHTML = `<span class="pill online"><span class="dot"></span>${t("أونلاين")} · ${t("حاضر من ")}${rec.check_in}${rec.late_minutes ? t(" · متأخر {1} دقيقة", { p1: (rec.late_minutes) }) : ''}</span>`;
    else statusEl.innerHTML = `<span class="pill amber"><span class="dot"></span>${t("لسه مسجلتش حضور النهارده")}</span>`;

    if (!canAny(['attendance.check_in', 'attendance.check_out'])) {
      $('#geoNote').textContent = t("مالكش صلاحية تسجيل حضور أو انصراف. كلّم الأدمن.");
    }
    inBtn.disabled = !today.can_check_in;
    outBtn.disabled = !today.can_check_out;
    inBtn.textContent = rec && rec.check_in ? t("مسجّل حضور {1}", { p1: (rec.check_in) }) : t("تسجيل الحضور");
    outBtn.textContent = rec && rec.check_out ? t("مسجّل انصراف {1}", { p1: (rec.check_out) }) : t("تسجيل الانصراف");
    inBtn.onclick = () => punch('in', inBtn);
    outBtn.onclick = () => punch('out', outBtn);
    state.trialMode = !!today.trial_mode;
    const banner = $('#trialBanner');
    if (banner) banner.innerHTML = today.trial_mode
      ? `<div class="trial-banner"><b>${t("وضع التجربة")}</b> — ${t("تقدر تسجّل من أي مكان، واللوكيشن بيتابع حتى بره نطاق العمل.")}</div>`
      : '';
    const schedNote = $('#schedNote');
    if (schedNote && today.work_start) {
      schedNote.textContent = t("مواعيدك: من {1} لـ {2}", { p1: fmt12(today.work_start), p2: fmt12(today.work_end) });
    }
    await syncTracking();
  } catch (err) {
    // السيرفر ما ردّش: الزراير بتفضل شغالة بدل ما تتقفل، والمستخدم بيعرف إن فيه مشكلة
    if (inBtn) { inBtn.disabled = !can('attendance.check_in'); inBtn.onclick = () => punch('in', inBtn); }
    if (outBtn) { outBtn.disabled = !can('attendance.check_out'); outBtn.onclick = () => punch('out', outBtn); }
    const note = $('#geoNote');
    if (note) note.textContent = t("مش قادرين نجيب بيانات اليوم من السيرفر. جرّب التسجيل أو اعمل تحديث.");
    throw err;
  }
}

const GEO_TIMEOUT_MS = 12000;
const GEO_REUSE_MS = 45000;

function getPosition() {
  // لو التتبّع شغال وماسك موقع حديث، بنستخدمه بدل ما نطلب من المتصفح تاني
  // (طلب تاني والـ watch شغال ممكن يعلّق على بعض المتصفحات).
  if (track && track.last && track.at && Date.now() - track.at < GEO_REUSE_MS) {
    return Promise.resolve({ lat: track.last.lat, lng: track.last.lng, accuracy: track.last.accuracy });
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error(t("المتصفح مش بيدعم تحديد الموقع.")));
    let done = false;
    const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); fn(value); };
    // ساعة أمان: لو المتصفح ما ردّش خالص (زي لما المستخدم يسيب نافذة السماح مفتوحة)
    // بنفكّ الزرار وبنديله رسالة، عشان الشاشة ما تعلّقش أبدًا.
    const timer = setTimeout(() => finish(reject, new Error(t("المتصفح ما ردّش على طلب اللوكيشن. افتح اللوكيشن وجرّب تاني."))), GEO_TIMEOUT_MS + 3000);
    navigator.geolocation.getCurrentPosition(
      (pos) => finish(resolve, { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => finish(reject, new Error(err.code === 1
        ? t("لازم تسمح للمتصفح بالوصول للوكيشن عشان نقدر نسجّل.")
        : t("مش قادرين نحدد مكانك. جرّب تاني في مكان مفتوح."))),
      { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: 30000 },
    );
  });
}

async function apiWithRetry(path, options, tries = 2) {
  let lastErr = null;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await api(path, options);
    } catch (err) {
      lastErr = err;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 900));
    }
  }
  throw lastErr;
}

async function punch(kind, btn) {
  if (btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  btn.disabled = true;
  btn.classList.add('btn-busy');
  const say = (txt) => { btn.textContent = txt; };
  const word = kind === 'in' ? t("تسجيل الحضور") : t("تسجيل الانصراف");
  // ساعة أمان نهائية: مهما حصل، الزرار بيتفكّ ومفيش ريفريش
  const guard = setTimeout(() => {
    if (btn.dataset.busy !== '1') return;
    delete btn.dataset.busy;
    btn.classList.remove('btn-busy');
    btn.disabled = false;
    btn.textContent = word;
    toast(t("العملية خدت وقت طويل. جرّب تاني."), 'error');
  }, 75000);
  let result = null;
  let errMsg = null;
  try {
    say(t("بنجيب اللوكيشن…"));
    const geo = await getPosition();
    say(t("بنحفظ…"));
    result = await apiWithRetry(`/api/${kind === 'in' ? 'check-in' : 'check-out'}`, {
      method: 'POST',
      body: { ...geo, device_id: deviceId(), platform: navigator.platform || '' },
      timeoutMs: 15000,
    }, 2);
  } catch (err) {
    // مش عارفين التسجيل حصل ولا لأ (الشبكة قطعت بعد الإرسال): بنسأل السيرفر عن الحقيقة
    say(t("بنأكد التسجيل…"));
    const truth = await api('/api/today', { timeoutMs: 12000 }).catch(() => null);
    const rec = truth && truth.record;
    if (rec && (kind === 'in' ? rec.check_in : rec.check_out)) result = { record: rec, late_minutes: rec.late_minutes || 0 };
    else errMsg = err.message;
  } finally {
    clearTimeout(guard);
    delete btn.dataset.busy;
    btn.classList.remove('btn-busy');
    btn.disabled = false;
    btn.textContent = word;
  }
  if (result) {
    toast(kind === 'in' ? t("تم تسجيل حضورك") : t("تم تسجيل انصرافك"));
    if (kind === 'in') startTracking(); else stopTracking();
    if (kind === 'in' && result.late_minutes > 0) toast(t("سجّلت متأخر {1} دقيقة", { p1: (result.late_minutes) }), 'error');
  } else {
    toast(errMsg || t("حصل خطأ، جرّب تاني."), 'error');
  }
  // الشاشة بتتحدّث من غير ما نستنى أي حاجة، والزرار بيرجع لحالته الطبيعية
  render().catch(() => {});
}

function viewHistory() {
  return `
    <div class="card">
      <div class="month-bar">
        <h2 style="font-size:15.5px">${t("السجل التاريخي")}</h2>
        <input type="month" id="monthPicker" value="${state.month}" />
      </div>
      <div id="historyBody"><div class="empty">${t("جاري التحميل…")}</div></div>
    </div>
    <div class="card">
      <div class="card-title"><h2>${t("ملخص ")}${monthLabel(state.month)}</h2></div>
      <div id="historySummary"><div class="empty">—</div></div>
    </div>`;
}

async function loadHistory() {
  const data = await api(`/api/history?month=${state.month}`);
  $('#historySummary').innerHTML = summaryHtml(data.summary);
  const body = $('#historyBody');
  if (!data.rows.length) {
    body.innerHTML = t("<div class=\"empty\">مفيش سجلات في الشهر ده.</div>");
  } else {
    body.innerHTML = `
      <table class="table">
        <thead><tr><th>${t("اليوم")}</th><th>${t("حضور")}</th><th>${t("انصراف")}</th><th>${t("صافي")}</th><th>${t("الحالة")}</th></tr></thead>
        <tbody>
          ${data.rows.map((r) => `
            <tr>
              <td>${esc(r.work_date.slice(8))}/${esc(r.work_date.slice(5, 7))} · ${esc(dayLabel(r.work_date).split(t("،"))[0])}</td>
              <td>${r.check_in || '—'}</td>
              <td>${r.check_out || '—'}</td>
              <td>${fmtHours(r.net_hours)}</td>
              <td>${r.late_minutes ? statusChip('late') : ''}${r.early_leave_minutes ? `<span class="pill amber"><span class="dot"></span>${t("انصراف مبكر {1} دقيقة", { p1: (r.early_leave_minutes) })}</span>` : ''}${!r.late_minutes && !r.early_leave_minutes ? statusChip(r.status) : ''}</td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  }
  $('#monthPicker').onchange = (e) => {
    state.month = e.target.value || monthNow();
    loadHistory();
    const title = $('.card-title h2');
    if (title) title.textContent = t("ملخص {1}", { p1: (monthLabel(state.month)) });
  };
}

function viewLeave() {
  const today = new Date().toISOString().slice(0, 10);
  return `
    <div class="card">
      <div class="card-title"><h2>${t("طلب إجازة")}</h2></div>
      <form id="leaveForm" class="form-grid">
        <label class="field"><span>${t("نوع الإجازة")}</span>
          <select name="type" required>
            <option value="annual">${t("إجازة سنوية")}</option>
            <option value="sick">${t("إجازة مرضية")}</option>
            <option value="unpaid">${t("إجازة بدون راتب")}</option>
            <option value="emergency">${t("إجازة طارئة")}</option>
          </select>
        </label>
        <div class="two-col">
          <label class="field"><span>${t("من تاريخ")}</span><input type="date" name="start_date" required /></label>
          <label class="field"><span>${t("إلى تاريخ")}</span><input type="date" name="end_date" required /></label>
        </div>
        <label class="field"><span>${t("السبب")}</span><textarea name="reason" required placeholder=${t("\"اكتب سبب الإجازة\"")}></textarea></label>
        <button class="btn btn-primary" type="submit">${t("إرسال الطلب")}</button>
      </form>
    </div>
    <div class="card">
      <div class="card-title"><h2>${t("طلبات الإجازة")}</h2></div>
      <div id="leaveList"><div class="empty">${t("جاري التحميل…")}</div></div>
    </div>
    <div class="card">
      <div class="card-title"><h2>${t("طلب تصحيح سجل")}</h2></div>
      <form id="corrForm" class="form-grid">
        <label class="field"><span>${t("تاريخ العمل")}</span><input type="date" name="work_date" max="${today}" required /></label>
        <div class="two-col">
          <label class="field"><span>${t("وقت الحضور")}</span><input type="time" name="check_in_time" /></label>
          <label class="field"><span>${t("وقت الانصراف")}</span><input type="time" name="check_out_time" /></label>
        </div>
        <label class="field"><span>${t("السبب")}</span><textarea name="reason" required placeholder=${t("\"مثال: نسيت أسجل الانصراف\"")}></textarea></label>
        <button class="btn btn-outline" type="submit">${t("إرسال طلب التصحيح")}</button>
      </form>
    </div>
    <div class="card">
      <div class="card-title"><h2>${t("طلبات التصحيح")}</h2></div>
      <div id="corrList"><div class="empty">${t("جاري التحميل…")}</div></div>
    </div>`;
}

async function loadLeave() {
  const [leaves, corrections] = await Promise.all([api('/api/leaves'), api('/api/corrections')]);
  $('#leaveList').innerHTML = leaves.rows.length ? leaves.rows.map((r) => `
    <div class="row-item">
      <div><div class="t1">${esc(r.type_label)}</div><div class="t2">${t("من ")}${esc(r.start_date)}${t(" إلى ")}${esc(r.end_date)}${r.admin_note ? ` · ${esc(r.admin_note)}` : ''}</div></div>
      ${statusChip(r.status)}
    </div>`).join('') : t("<div class=\"empty\">مفيش طلبات إجازة لسه.</div>");

  $('#corrList').innerHTML = corrections.rows.length ? corrections.rows.map((r) => `
    <div class="row-item">
      <div><div class="t1">${esc(r.work_date)}</div><div class="t2">${t("حضور ")}${esc(r.check_in_time || '—')} ·${t(" انصراف ")}${esc(r.check_out_time || '—')}</div></div>
      ${statusChip(r.status)}
    </div>`).join('') : t("<div class=\"empty\">مفيش طلبات تصحيح.</div>");

  $('#leaveForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/leaves', { method: 'POST', body: Object.fromEntries(f) });
      toast(t("تم إرسال طلب الإجازة"));
      loadLeave();
    } catch (err) { toast(err.message, 'error'); }
  };
  $('#corrForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      await api('/api/corrections', { method: 'POST', body: f });
      toast(t("تم إرسال طلب التصحيح"));
      loadLeave();
    } catch (err) { toast(err.message, 'error'); }
  };
}

function viewNotifications() {
  return `${can('chat.send') ? `<div class="card"><div class="card-title"><h2>${t("محادثة الإدارة")}</h2></div><div id="chatBox" class="chat-box"><div class="empty">${t("جاري التحميل…")}</div></div>
    <form id="chatForm" class="chat-form"><input name="body" placeholder="${t("اكتب رسالتك…")}" maxlength="2000" required /><button class="btn btn-primary btn-sm" type="submit">${t("إرسال")}</button></form></div>` : ''}
    <div class="card"><div class="card-title"><h2>${t("ملاحظات وإعلانات الإدارة")}</h2></div><div id="notesList"><div class="empty">${t("جاري التحميل…")}</div></div></div>
    <div class="card"><div class="card-title"><h2>${t("الإشعارات")}</h2></div><div id="notifList"><div class="empty">${t("جاري التحميل…")}</div></div></div>`;
}

async function loadChat() {
  const box = $('#chatBox');
  if (!box || !can('chat.send')) return;
  try {
    const data = await api('/api/chat');
    box.innerHTML = data.messages.length ? data.messages.map((m) => `
      <div class="chat-msg ${m.admin ? 'them' : 'me'}">
        <div class="chat-body">${esc(m.body)}</div>
        <div class="chat-meta">${esc(m.from)} · ${shortWhen(m.at)}</div>
      </div>`).join('') : `<div class="empty">${t("مفيش رسائل — اكتب أول رسالة للإدارة.")}</div>`;
    box.scrollTop = box.scrollHeight;
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  const form = $('#chatForm');
  if (form && !form.dataset.bound) {
    form.dataset.bound = '1';
    form.onsubmit = async (e) => {
      e.preventDefault();
      const input = form.elements.body;
      const body = input.value.trim();
      if (!body) return;
      try {
        await api('/api/chat', { method: 'POST', body: { body } });
        input.value = '';
        loadChat();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

async function loadNotes() {
  const box = $('#notesList');
  if (!box) return;
  try {
    const data = await api('/api/notes');
    box.innerHTML = data.notes.length ? data.notes.map((n) => `
      <div class="req-card" data-note="${n.id}">
        <div class="head">
          <span class="who">${esc(n.from)}</span>
          ${n.broadcast ? `<span class="pill blue"><span class="dot"></span>${t("إعلان للجميع")}</span>` : `<span class="pill"><span class="dot"></span>${t("ملاحظة خاصة")}</span>`}
        </div>
        <div class="reason">${esc(n.body)}</div>
        <div class="meta">${shortWhen(n.at)}${n.read ? '' : ` · <b>${t("جديد")}</b>`}</div>
      </div>`).join('') : `<div class="empty">${t("مفيش ملاحظات.")}</div>`;
    box.querySelectorAll('[data-note]').forEach((el) => {
      el.onclick = async () => {
        try { await api('/api/notes/read', { method: 'POST', body: { id: Number(el.dataset.note) } }); el.querySelector('.meta b')?.remove(); } catch (e) { /* ignore */ }
      };
    });
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function loadNotifications() {
  await loadChat();
  await loadNotes();
  const data = await api('/api/notifications');
  $('#notifList').innerHTML = data.rows.length ? data.rows.map((n) => `
    <div class="row-item" style="align-items:flex-start">
      <div><div class="t1">${esc(n.title)}</div><div class="t2">${esc(n.body || '')}</div></div>
      ${n.is_read ? '' : t("<span class=\"pill\"><span class=\"dot\"></span>جديد</span>")}
    </div>`).join('') : t("<div class=\"empty\">مفيش إشعارات.</div>");
  await api('/api/notifications/read', { method: 'POST' });
  state.notifUnread = 0;
  const nav = $('#nav');
  if (nav) nav.innerHTML = navHtml();
}

function viewProfile() {
  const u = state.me;
  return `
    <div class="card">
      <div class="card-title"><h2>${t("الملف الشخصي")}</h2><span class="sub">${esc(roleLabel(u.role))}</span></div>
      <div class="emp-item" style="border:none;padding-top:0">
        <div class="avatar" style="width:52px;height:52px;font-size:20px">${esc(u.name.trim().charAt(0))}</div>
        <div class="grow">
          <div class="t1" style="font-size:16px">${esc(u.name)}</div>
          <div class="t2">${esc(u.job_title || t("موظف"))} · ${esc(u.department || '—')}</div>
        </div>
      </div>
      <div class="row-item"><span class="t2">${t("كود الموظف")}</span><b>${esc(u.employee_code || '—')}</b></div>
      <div class="row-item"><span class="t2">${t("اسم المستخدم")}</span><b>${esc(u.username)}</b></div>
      <div class="row-item"><span class="t2">${t("البريد")}</span><b>${esc(u.email || '—')}</b></div>
      <div class="row-item"><span class="t2">${t("الموبايل")}</span><b>${esc(u.phone || '—')}</b></div>
      <div class="row-item"><span class="t2">${t("الدور")}</span><b>${esc(roleLabel(u.role))}</b></div>
    </div>
    <button class="btn btn-outline" id="openSettings" style="margin-bottom:12px">${t("افتح الإعدادات")}</button>
    <button class="btn btn-ghost" id="logoutBtn" style="margin-bottom:20px">${t("تسجيل الخروج")}</button>
    <p class="made" style="text-align:center">Made with <span class="heart">❤</span> by BeConnected</p>`;
}

function loadProfile() {
  const openSettings = $('#openSettings');
  if (openSettings) openSettings.onclick = () => { state.tab = 'settings'; render(); };
  $('#logoutBtn').onclick = logout;
}

/* ---------------- المظهر (فاتح / غامق / تلقائي) ---------------- */
const DEVICE_KEY = 'wa_device_id';

function deviceId() {
  try {
    let v = localStorage.getItem(DEVICE_KEY);
    if (!v) {
      v = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_KEY, v);
    }
    return v;
  } catch (e) {
    return 'no-storage';
  }
}

const THEME_KEY = 'wa_theme';

function savedTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'auto') return v;
  } catch (e) { /* ignore */ }
  return 'auto';
}

function applyTheme(theme) {
  const t = theme || savedTheme();
  const dark = t === 'dark' || (t === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0b1413' : '#0f766e');
  try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* ignore */ }
}

function themeLabel(theme) {
  if (theme === 'dark') return t("غامق");
  if (theme === 'light') return t("فاتح");
  return t("تلقائي");
}

if (window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => { if (savedTheme() === 'auto') applyTheme('auto'); };
  if (mq.addEventListener) mq.addEventListener('change', onChange);
  else if (mq.addListener) mq.addListener(onChange);
}

/* ---------------- admin ---------------- */
function adminTabList() {
  const tabs = [];
  if (can('admin.employees.manage')) tabs.push(['employees', t("الموظفون")]);
  if (can('admin.requests.review')) tabs.push(['requests', t("الطلبات")]);
  if (canAny(['admin.records.view_all', 'admin.overtime.approve'])) tabs.push(['records', t("السجلات")]);
  if (canAny(['admin.records.view_all', 'admin.location.manage'])) tabs.push(['location', t("الموقع")]);
  if (can('admin.chat.manage')) tabs.push(['chat', t("المحادثات")]);
  if (canAny(['admin.employees.manage', 'admin.day.review'])) tabs.push(['notes', t("ملاحظات")]);
  if (can('admin.day.review')) tabs.push(['day', t("اليوم")]);
  if (can('admin.reports.view')) tabs.push(['reports', t("التقارير")]);
  if (can('admin.audit.view')) tabs.push(['audit', t("سجل التدقيق")]);
  if (can('admin.settings.manage')) tabs.push(['cfg', t("الإعدادات")]);
  if (can('admin.permissions.manage')) tabs.push(['permissions', t("الصلاحيات")]);
  return tabs;
}

function viewAdmin() {
  const tabs = adminTabList();
  if (!tabs.length) return t("<div class=\"card\"><div class=\"empty\">مالكش صلاحيات إدارية.</div></div>");
  if (!tabs.some(([k]) => k === state.adminTab)) state.adminTab = tabs[0][0];
  return `
    <div class="card">
      <div class="card-title"><h2>${t("لوحة الإدارة")}</h2><span class="sub">${t("أدمن")}</span></div>
      <div class="tabs" id="adminTabs">
        ${tabs.map(([k, label]) => `<button data-atab="${k}" class="${state.adminTab === k ? 'active' : ''}">${label}</button>`).join('')}
      </div>
      <div id="adminBody"><div class="empty">${t("جاري التحميل…")}</div></div>
    </div>`;
}

async function loadAdmin() {
  document.querySelectorAll('#adminTabs button').forEach((b) => {
    b.onclick = () => {
      if (state.adminTab === b.dataset.atab) return;
      state.adminTab = b.dataset.atab;
      render();
    };
  });
  const body = $('#adminBody');
  if (state.adminTab === 'employees') return adminEmployees(body);
  if (state.adminTab === 'requests') return adminRequests(body);
  if (state.adminTab === 'chat') return adminChat(body);
  if (state.adminTab === 'notes') return adminNotes(body);
  if (state.adminTab === 'day') return adminDay(body);
  if (state.adminTab === 'reports') return adminReport(body);
  if (state.adminTab === 'audit') return adminAudit(body);
  if (state.adminTab === 'cfg') return adminConfig(body);
  if (state.adminTab === 'location') return adminLocation(body);
  if (state.adminTab === 'permissions') return adminPermissions(body);
  return adminRecords(body);
}

const DAY_KEYS = [0, 1, 2, 3, 4, 5, 6];
function dayName(d) {
  return [t("الأحد"), t("الاثنين"), t("الثلاثاء"), t("الأربعاء"), t("الخميس"), t("الجمعة"), t("السبت")][d] || '';
}

function scheduleFormHtml(id, sched) {
  return `
    <form class="form-grid sched-form" data-sched-form="${id}" style="margin-top:10px">
      <div class="two-col">
        <label class="field"><span>${t("الحضور")}</span><input type="time" name="start" value="${esc(sched.start)}" required /></label>
        <label class="field"><span>${t("الانصراف")}</span><input type="time" name="end" value="${esc(sched.end)}" required /></label>
      </div>
      <div class="sched-days">
        ${DAY_KEYS.map((d) => `<label class="sched-day"><input type="checkbox" name="day" value="${d}" ${sched.days.includes(d) ? 'checked' : ''} /><span>${dayName(d)}</span></label>`).join('')}
      </div>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" type="submit">${t("حفظ المواعيد")}</button>
        <button class="btn btn-ghost btn-sm" type="button" data-sched-reset="${id}">${t("رجّع للافتراضي")}</button>
      </div>
    </form>`;
}

async function adminEmployees(body) {
  const data = await api('/api/admin/employees');
  const devData = can('admin.devices.manage') ? await api('/api/admin/devices').catch(() => ({ devices: [] })) : { devices: [] };
  if (!body.isConnected) return;
  const employees = data.rows.filter((u) => u.role !== 'admin');
  const admins = data.rows.filter((u) => u.role === 'admin');
  body.innerHTML = `
    <details class="card" style="box-shadow:none;border:1px dashed var(--line);margin:0 0 12px;padding:12px">
      <summary style="font-weight:800;font-size:14px;cursor:pointer">+${t(" إضافة حساب جديد")}</summary>
      <form id="addEmpForm" class="form-grid" style="margin-top:12px">
        <label class="field"><span>${t("الاسم")}</span><input name="name" required /></label>
        <div class="two-col">
          <label class="field"><span>${t("اسم المستخدم")}</span><input name="username" required placeholder="ahmed" /></label>
          <label class="field"><span>${t("كلمة المرور المؤقتة")}</span><input name="password" value="123456789" minlength="8" /></label>
        </div>
        <div class="two-col">
          <label class="field"><span>${t("كود الموظف")}</span><input name="employee_code" placeholder="EMP-1026" /></label>
          <label class="field"><span>${t("المسمى الوظيفي")}</span><input name="job_title" /></label>
        </div>
        <div class="two-col">
          <label class="field"><span>${t("القسم")}</span><input name="department" /></label>
          <label class="field"><span>${t("الدور")}</span>
            <select name="role">
              <option value="employee">${t("موظف")}</option>
              <option value="supervisor">${t("مشرف")}</option>
              <option value="admin">${t("أدمن")}</option>
            </select>
          </label>
        </div>
        <button class="btn btn-primary" type="submit">${t("إنشاء الحساب")}</button>
      </form>
    </details>
    <div class="section-label">${t("الموظفون (")}${employees.length})</div>
    <div id="empList">
      ${employees.map((u) => `
        <div class="emp-item">
          <div class="emp-top">
            <div class="avatar">${esc(u.name.trim().charAt(0))}</div>
            <div class="grow">
              <div class="t1">${esc(u.name)} ${onlineBadge(u.today_status === 'open')} ${u.is_test ? `<span class="pill grey"><span class="dot"></span>${t("حساب تجربة")}</span>` : ''} ${u.trial_mode ? `<span class="pill amber"><span class="dot"></span>${t("وضع التجربة")}</span>` : ''} ${u.active ? '' : t("<span class=\"pill red\"><span class=\"dot\"></span>موقوف</span>")}</div>
              <div class="t2">${esc(u.employee_code || '—')} · ${esc(u.job_title || '—')} · ${esc(u.username)}</div>
              <div class="t2">${u.schedule ? `${t("المواعيد:")} ${esc(fmt12(u.schedule.start))} – ${esc(fmt12(u.schedule.end))} · ${u.schedule.custom ? t("مواعيد خاصة") : t("المواعيد الافتراضية")}` : '—'}</div>
            </div>
          </div>
          <div class="btn-row emp-actions">
            <select data-role="${u.id}" class="btn btn-ghost btn-sm" style="padding:7px 8px">
              <option value="employee" ${u.role === 'employee' ? 'selected' : ''}>${t("موظف")}</option>
              <option value="supervisor" ${u.role === 'supervisor' ? 'selected' : ''}>${t("مشرف")}</option>
              <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>${t("أدمن")}</option>
            </select>
            <button class="btn btn-ghost btn-sm" data-toggle="${u.id}" data-active="${u.active ? 1 : 0}">${u.active ? t("إيقاف") : t("تفعيل")}</button>
            <button class="btn btn-ghost btn-sm" data-sched-toggle="${u.id}">${t("المواعيد")}</button>
            <button class="btn btn-ghost btn-sm" data-test-toggle="${u.id}" data-on="${u.is_test ? 1 : 0}">${u.is_test ? t("حساب عادي") : t("حساب تجربة")}</button>
            <button class="btn btn-ghost btn-sm" data-reset="${u.id}">${t("كلمة المرور")}</button>
            <button class="btn btn-ghost btn-sm" data-del="${u.id}">${t("حذف")}</button>
          </div>
          <div id="sched-${u.id}"></div>
          ${deviceBlock(u, devData.devices)}
        </div>`).join('') || t("<div class=\"empty\">مفيش موظفين.</div>")}
    </div>
    <div class="section-label">${t("حسابات إدارية (")}${admins.length})</div>
    ${admins.map((u) => `<div class="emp-item"><div class="emp-top"><div class="avatar">${esc(u.name.trim().charAt(0))}</div>
      <div class="grow"><div class="t1">${esc(u.name)}${u.is_primary ? ` <span class="pill blue"><span class="dot"></span>${t("الأساسي")}</span>` : ''}</div><div class="t2">${esc(u.username)} · ${esc(roleLabel(u.role))}</div></div></div></div>`).join('')}
  `;

  const addForm = $('#addEmpForm');
  if (addForm) addForm.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/employees', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      toast(t("تم إنشاء الحساب"));
      adminEmployees(body);
    } catch (err) { toast(err.message, 'error'); }
  };

  body.querySelectorAll('[data-test-toggle]').forEach((b) => {
    b.onclick = async () => {
      const on = b.dataset.on !== '1';
      try {
        await api(`/api/admin/users/${b.dataset.testToggle}/test-account`, { method: 'POST', body: { is_test: on } });
        toast(on ? t("اتعلّم كحساب تجربة — مستبعد من التقارير") : t("رجع حساب عادي — بيتحسب في التقارير"));
        adminEmployees(body);
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  body.querySelectorAll('[data-sched-toggle]').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.schedToggle;
      const box = document.getElementById(`sched-${id}`);
      if (!box) return;
      if (box.dataset.open === '1') { box.innerHTML = ''; box.dataset.open = '0'; return; }
      try {
        const data = await api(`/api/admin/users/${id}/schedule`);
        box.innerHTML = scheduleFormHtml(id, data.schedule);
        box.dataset.open = '1';
        const form = box.querySelector('[data-sched-form]');
        form.onsubmit = async (e) => {
          e.preventDefault();
          const fd = new FormData(form);
          const days = fd.getAll('day').map(Number);
          try {
            await api(`/api/admin/users/${id}/schedule`, { method: 'POST', body: { start: fd.get('start'), end: fd.get('end'), days } });
            toast(t("تم حفظ المواعيد"));
            adminEmployees(body);
          } catch (err) { toast(err.message, 'error'); }
        };
        box.querySelector('[data-sched-reset]').onclick = async () => {
          try {
            await api(`/api/admin/users/${id}/schedule`, { method: 'POST', body: { reset: true } });
            toast(t("رجعت للافتراضي"));
            adminEmployees(body);
          } catch (err) { toast(err.message, 'error'); }
        };
      } catch (err) { toast(err.message, 'error'); }
    };
  });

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
        toast(t("تم تغيير لافتة الدور"));
        adminEmployees(body);
      } catch (err) { toast(err.message, 'error'); adminEmployees(body); }
    };
  });
  body.querySelectorAll('[data-reset]').forEach((b) => {
    b.onclick = async () => {
      const pw = prompt(t("كلمة مرور جديدة (٨ حروف على الأقل):"));
      if (!pw) return;
      try {
        await api(`/api/admin/employees/${b.dataset.reset}`, { method: 'PATCH', body: { password: pw } });
        toast(t("تم تغيير كلمة المرور"));
      } catch (err) { toast(err.message, 'error'); }
    };
  });
  body.querySelectorAll('[data-dev]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api(`/api/admin/devices/${b.dataset.dev}/${b.dataset.act}`, { method: 'POST' });
        toast(t("تم الحفظ"));
        adminEmployees(body);
      } catch (err) { toast(err.message, 'error'); b.disabled = false; }
    };
  });
  body.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm(t("حذف الموظف نهائيًا مع كل سجلاته؟"))) return;
      try {
        await api(`/api/admin/employees/${b.dataset.del}`, { method: 'DELETE' });
        toast(t("تم الحذف"));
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
      <div class="meta">${kind === 'leave' ? t("{1} · من {2} إلى {3}", { p1: (esc(r.type_label)), p2: (esc(r.start_date)), p3: (esc(r.end_date)) }) : t("تصحيح يوم {1} · حضور {2} · انصراف {3}", { p1: (esc(r.work_date)), p2: (esc(r.check_in_time || '—')), p3: (esc(r.check_out_time || '—')) })}</div>
      <div class="reason">${esc(r.reason || '')}</div>
      ${r.status === 'pending' ? `
        <div class="inline-note">
          <input placeholder=${t("\"ملاحظة (اختياري)\" data-note=\"")}${kind}-${r.id}" />
        </div>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn btn-primary btn-sm" data-review="${kind}-${r.id}-approve">${t("موافقة")}</button>
          <button class="btn btn-danger btn-sm" data-review="${kind}-${r.id}-reject">${t("رفض")}</button>
        </div>` : (r.admin_note ? `<div class="meta">${t("ملاحظة: ")}${esc(r.admin_note)}</div>` : '')}
    </div>`;

  body.innerHTML = `
    <div class="section-label">${t("طلبات إجازة (")}${pendingLeaves.length}${t(" معلّق)")}</div>
    ${data.leaves.slice(0, 12).map((r) => review('leave', r)).join('') || t("<div class=\"empty\">مفيش طلبات.</div>")}
    <div class="section-label">${t("طلبات تصحيح (")}${pendingCorr.length}${t(" معلّق)")}</div>
    ${data.corrections.slice(0, 12).map((r) => review('correction', r)).join('') || t("<div class=\"empty\">مفيش طلبات.</div>")}
  `;

  body.querySelectorAll('[data-review]').forEach((b) => {
    b.onclick = async () => {
      const [kind, id, action] = b.dataset.review.split('-');
      const noteEl = body.querySelector(`[data-note="${kind}-${id}"]`);
      const note = noteEl ? noteEl.value : '';
      try {
        await api(`/api/admin/requests/${kind}/${id}`, { method: 'POST', body: { action, note } });
        toast(action === 'approve' ? t("تمت الموافقة") : t("تم الرفض"));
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
      <label class="field" style="margin:0"><span>${t("الموظف")}</span>
        <select id="adminEmpSelect">
          ${list.map((u) => `<option value="${u.id}" ${u.id === state.adminEmployeeId ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
        </select>
      </label>
      <label class="field" style="margin:0"><span>${t("الشهر")}</span>
        <input type="month" id="adminMonthPicker" value="${state.adminMonth}" />
      </label>
    </div>
    <div id="adminRecordsBody"><div class="empty">${t("جاري التحميل…")}</div></div>`;

  $('#adminEmpSelect').onchange = (e) => { state.adminEmployeeId = Number(e.target.value); loadAdminRecords(); };
  $('#adminMonthPicker').onchange = (e) => { state.adminMonth = e.target.value; loadAdminRecords(); };
  await loadAdminRecords();
}

async function loadAdminRecords() {
  const box = $('#adminRecordsBody');
  if (!box) return;
  if (!state.adminEmployeeId) { box.innerHTML = t("<div class=\"empty\">مفيش موظفين.</div>"); return; }
  const data = await api(`/api/admin/history?user_id=${state.adminEmployeeId}&month=${state.adminMonth}`);
  box.innerHTML = `
    ${summaryHtml(data.summary)}
    <div style="height:12px"></div>
    ${data.rows.length ? `<table class="table">
      <thead><tr><th>${t("اليوم")}</th><th>${t("حضور")}</th><th>${t("انصراف")}</th><th>${t("صافي")}</th><th>${t("الحالة")}</th><th>${t("إضافي")}</th></tr></thead>
      <tbody>
        ${data.rows.map((r) => `
          <tr>
            <td>${esc(r.work_date.slice(5))}</td>
            <td>${r.check_in || '—'}</td>
            <td>${r.check_out || '—'}</td>
            <td>${fmtHours(r.net_hours)}</td>
            <td>${r.work_date === dayKeyToday() && r.check_in ? onlineBadge(!r.check_out) : '—'}</td>
            <td>${r.overtime_minutes > 0
              ? `<button class="btn btn-sm ${r.overtime_approved ? 'btn-primary' : 'btn-ghost'}" data-ot="${r.id}" data-approved="${r.overtime_approved ? 1 : 0}">${r.overtime_approved ? t("معتمد") : t("اعتماد")}</button>`
              : '—'}</td>
          </tr>`).join('')}
      </tbody></table>` : t("<div class=\"empty\">مفيش سجلات الشهر ده.</div>")}`;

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
${t("      علّم ✔ عند الصلاحية اللي عايز تفعّلها للحساب. التغيير بيتحفظ فورًا وبيسري على السيرفر.\n    ")}</p>
    ${data.users.map((u) => `
      <div class="req-card">
        <div class="head">
          <span class="who">${esc(u.name)} ${u.permissions.includes('attendance.anywhere') ? `<span class="pill amber"><span class="dot"></span>${t("وضع التجربة")}</span>` : ''}</span>
          <span class="pill ${u.role === 'admin' ? '' : 'grey'}"><span class="dot"></span>${u.role === 'admin' ? t("أدمن") : t("موظف")}</span>
        </div>
        <div class="meta">${esc(u.username)} · ${esc(roleLabel(u.role))}${u.active ? '' : t(" · موقوف")}</div>
        <div style="margin-top:8px">
          <div class="section-label" style="margin:4px 0 2px">${t("صلاحيات التشغيل")}</div>
          ${byScope('employee').map((p) => `
            <label class="perm-row">
              <input type="checkbox" data-perm="${u.id}|${p.key}" ${u.permissions.includes(p.key) ? 'checked' : ''} />
              <span>
                <span class="perm-label">${esc(I18N.getLang() === 'en' ? (p.label_en || p.label) : p.label)}</span>
                <span class="perm-desc">${esc((I18N.getLang() === 'en' ? (p.description_en || p.description) : p.description) || '')}</span>
              </span>
            </label>`).join('')}
          <div class="section-label" style="margin:12px 0 2px">${t("صلاحيات الإدارة")}</div>
          ${byScope('admin').map((p) => `
            <label class="perm-row">
              <input type="checkbox" data-perm="${u.id}|${p.key}" ${u.permissions.includes(p.key) ? 'checked' : ''} />
              <span>
                <span class="perm-label">${esc(I18N.getLang() === 'en' ? (p.label_en || p.label) : p.label)}</span>
                <span class="perm-desc">${esc((I18N.getLang() === 'en' ? (p.description_en || p.description) : p.description) || '')}</span>
              </span>
            </label>`).join('')}
        </div>
      </div>`).join('')}`;

  body.querySelectorAll('[data-perm]').forEach((box) => {
    box.onchange = async () => {
      const [userId, key] = box.dataset.perm.split('|');
      try {
        await api('/api/admin/permissions', { method: 'POST', body: { user_id: Number(userId), key, granted: box.checked } });
        toast(box.checked ? t("تم تفعيل الصلاحية") : t("تم سحب الصلاحية"));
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
      <b style="font-size:13.5px">${t("تتبّع الموقع متوقف")}</b>
      <div class="geo-note" style="margin-top:6px">${t("المتصفح رفض إذن الموقع. عشان التتبّع يشتغل: من إعدادات الموقع في المتصفح اختار «السماح بالموقع»، وبعدين اعمل تحديث للصفحة.")}</div>
    </div>`;
  }
  if (!track.active) {
    return `<div class="card" style="padding:12px 14px;margin-bottom:12px"><div class="geo-note">${t("تتبّع الموقع بيبدأ لوحده بعد تسجيل الحضور، وبيقف مع تسجيل الانصراف.")}</div></div>`;
  }
  if (track.offline) {
    return `<div class="card" style="border-right:4px solid #b45309;padding:12px 14px;margin-bottom:12px">
      <b style="font-size:13.5px">${t("غير متصل — ")}${track.queue.length}${t(" قراءة في الانتظار")}</b>
      <div class="geo-note" style="margin-top:6px">${t("النت واقف أو السيرفر مش متاح. القراءات محفوظة على جهازك وهتتبعت لوحدها أول ما الاتصال يرجع.")}</div>
    </div>`;
  }
  return `<div class="card" style="border-right:4px solid #0f766e;padding:12px 14px;margin-bottom:12px">
    <b style="font-size:13.5px">${t("تتبّع الموقع شغّال")}</b>
    <div class="geo-note" style="margin-top:6px">${t("بيبعت موقعك كل ٣٠ ثانية، وكمان لما تتحرك مسافة محسوسة. التتبّع بيشتغل بس طول ما الصفحة مفتوحة وقدّامك — لو قفلت التاب أو خرجت من التطبيق أو الشاشة اتقفلت، المتصفح بيوقف الإرسال.")}</div>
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
    if (res.in_range === false && !state.trialMode) toast(t("انت خارج نطاق العمل ({1} متر)", { p1: (res.distance_m) }), 'error');
  } catch (err) {
    if (/مسجّل انصراف|مش مسجّل حضور|صلاحية/.test(err.message)) stopTracking();
    else queuePing(pos);
  } finally {
    track.sending = false;
  }
}

function onTrackPosition(pos) {
  track.at = Date.now();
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
    toast(t("المتصفح رفض إذن الموقع، التتبّع وقف"), 'error');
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
  if (seconds < 60) return t("قبل {1} ثانية", { p1: (seconds) });
  const m = Math.round(seconds / 60);
  if (m < 60) return t("قبل {1} دقيقة", { p1: (m) });
  return t("قبل {1} ساعة", { p1: (Math.round(m / 60)) });
}

async function adminLocation(body) {
  const data = await api('/api/admin/location');
  const areas = can('admin.location.manage') ? await api('/api/admin/work-areas').catch(() => null) : null;

  const rowsHtml = data.rows.length ? data.rows.map((r) => {
    const status = r.offline
      ? t("<span class=\"pill amber\"><span class=\"dot\"></span>انقطع الاتصال</span>")
      : (!r.area
        ? t("<span class=\"pill grey\"><span class=\"dot\"></span>من غير نطاق</span>")
        : (r.out_of_range ? t("<span class=\"pill amber\"><span class=\"dot\"></span>خارج النطاق</span>") : t("<span class=\"pill\"><span class=\"dot\"></span>داخل النطاق</span>")));
    const last = r.last;
    return `<div class="card" style="box-shadow:none;border:1px solid var(--line);margin:0 0 10px;padding:12px 14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div>
          <div style="font-weight:800;font-size:14px">${esc(r.name)} ${onlineBadge(!r.offline)} ${r.trial_mode ? `<span class="pill amber"><span class="dot"></span>${t("وضع التجربة")}</span>` : ''}</div>
          <div class="sub" style="font-size:11.5px">${esc(r.employee_code || '')} ·${t(" حضور ")}${esc(r.check_in)}</div>
        </div>
        ${status}
      </div>
      <div class="geo-note" style="margin-top:8px">
        ${last
          ? t("{1}آخر تحديث {2}{3}{4}", { p1: (r.offline ? t("آخر موقع معروف — ") : ''), p2: (agoLabel(last.seconds_ago)), p3: (last.distance_m != null ? t(" · بعيد عن المركز {1} متر", { p1: (last.distance_m) }) : ''), p4: (last.accuracy ? t(" · دقة ±{1} م", { p1: (Math.round(last.accuracy)) }) : '') })
          : t("مفيش قراءات موقع لسه — التتبّع بيبدأ من موبايل الموظف وهو فاتح الصفحة.")}
      </div>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        ${last ? `<a class="btn btn-outline" style="flex:1;text-align:center;text-decoration:none" href="${last.map_url}" target="_blank" rel="noopener">${t("افتح على الخريطة")}</a>` : ''}
        <button class="btn btn-outline" style="flex:1" data-trail="${r.attendance_id}" data-user="${r.user_id}">${t("سكة الحركة (")}${r.ping_count})</button>
      </div>
      <div id="trail-${r.attendance_id}"></div>
    </div>`;
  }).join('') : t("<div class=\"empty\">محدش مسجّل حضور دلوقتي.</div>");

  const areaForm = '';
  body.innerHTML = `
    <div class="card-title" style="margin-bottom:8px"><h2 style="font-size:15px">${t("مين حاضر دلوقتي")}</h2><span class="sub">${data.rows.length}</span></div>
    ${rowsHtml}
    ${areaForm}`;

  body.querySelectorAll('[data-trail]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.trail;
      const box = document.getElementById(`trail-${id}`);
      if (box.dataset.open === '1') { box.innerHTML = ''; box.dataset.open = '0'; return; }
      box.innerHTML = t("<div class=\"empty\">جاري التحميل…</div>");
      try {
        const trail = await api(`/api/admin/location/${id}`);
        box.dataset.open = '1';
        if (!trail.pings.length) { box.innerHTML = t("<div class=\"empty\">مفيش قراءات لسه.</div>"); return; }
        const items = trail.pings.slice(-60).map((p) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--line)">
          <span style="font-size:12px">${new Date(p.recorded_at).toLocaleTimeString('en-US', { timeZone: TZ, hour12: true })}</span>
          <span style="font-size:12px">${p.distance_m == null ? '—' : t("{1} م", { p1: (p.distance_m) })}${p.in_range === 0 ? t(" · خارج") : ''}</span>
          <a href="${p.map_url}" target="_blank" rel="noopener" style="font-size:12px">${t("خريطة")}</a>
        </div>`).join('');
        box.innerHTML = `<div id="trailMap-${id}" class="zone-map" style="margin-top:10px"></div><div style="margin-top:10px">${items}</div>`;
        try {
          const path = await api(`/api/admin/path?user_id=${btn.dataset.user}&date=${dayKeyToday()}`);
          drawPathMap(`trailMap-${id}`, path);
        } catch (e) { /* الخريطة اختيارية */ }
      } catch (err) {
        box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      }
    };
  });

}

/* ---------------- الإعدادات ---------------- */
function viewSettings() {
  const lang = I18N.getLang();
  return `
    ${state.me.must_change_password ? `<div class="card" style="border-right:4px solid #b45309;padding:12px 14px">
      <b style="font-size:13.5px">${t("لازم تغيّر كلمة المرور قبل ما تبدأ.")}</b>
    </div>` : ''}
    <div class="card">
      <div class="card-title"><h2>${t("الإعدادات")}</h2><span class="sub">${esc(roleLabel(state.me.role))}</span></div>
      <div class="row-item">
        <span class="t2">${t("المظهر")}</span>
        <div class="seg">
          ${['light', 'auto', 'dark'].map((v) => `<button class="btn btn-sm ${(state.me.theme || 'auto') === v ? 'btn-primary' : 'btn-outline'}" data-theme-opt="${v}">${themeLabel(v)}</button>`).join('')}
        </div>
      </div>
      <div class="row-item">
        <span class="t2">${t("اللغة")}</span>
        <div style="display:flex;gap:6px">
          <button class="btn btn-sm ${lang === 'ar' ? 'btn-primary' : 'btn-outline'}" data-lang="ar">العربية</button>
          <button class="btn btn-sm ${lang === 'en' ? 'btn-primary' : 'btn-outline'}" data-lang="en">English</button>
        </div>
      </div>
      <p class="geo-note">${t("تغيير اللغة بيغير اتجاه الصفحة كلها فورًا.")}</p>
    </div>

    <div class="card">
      <div class="card-title"><h2>${t("كلمة المرور")}</h2></div>
      <form id="pwForm" class="form-grid">
        <label class="field"><span>${t("كلمة المرور الحالية")}</span><input type="password" name="current_password" required /></label>
        <label class="field"><span>${t("كلمة المرور الجديدة")}</span><input type="password" name="new_password" minlength="8" required /></label>
        <button class="btn btn-outline" type="submit">${t("حفظ")}</button>
      </form>
      <div class="row-item" style="margin-top:10px">
        <span class="t2">${t("كل الجلسات على كل الأجهزة هتتقفل، وهتحتاج تسجّل دخول تاني.")}</span>
        <button class="btn btn-ghost btn-sm" id="logoutAll">${t("تسجيل الخروج من كل الأجهزة")}</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><h2>${t("الإشعارات")}</h2></div>
      <p class="geo-note">${t("كل الإشعارات بتوصل جوه التطبيق بس — مفيش رسائل SMS ولا بوش خارجي.")}</p>
      <form id="prefsForm" class="form-grid">
        <label class="switch-row"><input type="checkbox" name="notify_requests" /> <span>${t("إشعارات الطلبات")}</span></label>
        <label class="switch-row"><input type="checkbox" name="notify_geofence" /> <span>${t("إشعارات الخروج من النطاق")}</span></label>
        <label class="switch-row"><input type="checkbox" name="notify_offline" /> <span>${t("إشعارات انقطاع الاتصال")}</span></label>
        <button class="btn btn-primary" type="submit">${t("حفظ")}</button>
      </form>
    </div>

    ${can('admin.location.manage') ? '<div class="card" id="zonesCard"><div class="empty">…</div></div><div class="card" id="workAreaCard"><div class="empty">…</div></div><div class="card" id="adminSettingsCard"></div>' : ''}`;
}

async function loadSettings() {
  document.querySelectorAll('[data-lang]').forEach((b) => {
    b.onclick = async () => {
      const lang = b.dataset.lang;
      if (lang === I18N.getLang()) return;
      I18N.setLang(lang);
      try { await api('/api/lang', { method: 'POST', body: { lang } }); } catch (e) { /* ignore */ }
      render();
    };
  });

  document.querySelectorAll('[data-theme-opt]').forEach((b) => {
    b.onclick = async () => {
      const theme = b.dataset.themeOpt;
      state.me.theme = theme;
      applyTheme(theme);
      try { await api('/api/theme', { method: 'POST', body: { theme } }); } catch (e) { /* ignore */ }
      render();
    };
  });

  const pw = $('#pwForm');
  if (pw) {
    pw.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/change-password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
        state.me.must_change_password = false;
        toast(t("تم تغيير كلمة المرور"));
        e.target.reset();
        render();
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  const logoutAll = $('#logoutAll');
  if (logoutAll) {
    logoutAll.onclick = async () => {
      if (!window.confirm(t("كل الجلسات على كل الأجهزة هتتقفل، وهتحتاج تسجّل دخول تاني."))) return;
      try {
        await api('/api/logout-all', { method: 'POST' });
        toast(t("تم تسجيل الخروج من كل الأجهزة"));
        showLogin();
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  const prefsForm = $('#prefsForm');
  if (prefsForm) {
    try {
      const prefs = await api('/api/prefs');
      ['notify_requests', 'notify_geofence', 'notify_offline'].forEach((k) => {
        const el = prefsForm.elements[k];
        if (el) el.checked = !!prefs.prefs[k];
      });
    } catch (e) { /* ignore */ }
    prefsForm.onsubmit = async (e) => {
      e.preventDefault();
      const body = {
        notify_requests: prefsForm.elements.notify_requests.checked,
        notify_geofence: prefsForm.elements.notify_geofence.checked,
        notify_offline: prefsForm.elements.notify_offline.checked,
      };
      try {
        await api('/api/prefs', { method: 'POST', body });
        toast(t("تم حفظ الإعدادات"));
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  if (can('admin.location.manage')) {
    const zcard = $('#zonesCard');
    if (zcard) { try { await renderZones(zcard); } catch (e) { zcard.innerHTML = `<div class="empty">${esc(e.message)}</div>`; } }
    const card = $('#workAreaCard');
    try {
      const areas = await api('/api/admin/work-areas');
      card.innerHTML = `<div class="card-title"><h2>${t("نطاق العمل")}</h2><span class="sub">${areas.default_area ? t("{1} متر", { p1: areas.default_area.radius_m }) : t("مش متحدد")}</span></div>` + workAreaFormHtml(areas);
      bindWorkAreaForm(card, areas);
    } catch (e) { card.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }

    const adminCard = $('#adminSettingsCard');
    try {
      const cfg = await api('/api/admin/settings');
      adminCard.innerHTML = `
        <div class="card-title"><h2>${t("إعدادات الأدمن")}</h2></div>
        <form id="adminCfgForm" class="form-grid">
          <label class="field"><span>${t("نصف القطر الافتراضي (متر)")}</span><input name="default_radius" inputmode="numeric" value="${cfg.default_radius}" required /></label>
          <div class="two-col">
            <label class="field"><span>${t("بداية العمل الافتراضية")}</span><input type="time" name="sched_start" value="${esc((cfg.schedule_defaults || {}).start || '09:00')}" /></label>
            <label class="field"><span>${t("نهاية العمل الافتراضية")}</span><input type="time" name="sched_end" value="${esc((cfg.schedule_defaults || {}).end || '17:00')}" /></label>
          </div>
          <div class="sched-days">
            ${DAY_KEYS.map((d) => `<label class="sched-day"><input type="checkbox" name="sched_day" value="${d}" ${((cfg.schedule_defaults || {}).days || [0,1,2,3,4]).includes(d) ? 'checked' : ''} /><span>${dayName(d)}</span></label>`).join('')}
          </div>
          <label class="field"><span>${t("مين يوصلهم إشعار الخروج من النطاق؟")}</span>
            <select name="alert_audience">
              <option value="admins" ${cfg.alert_audience === 'admins' ? 'selected' : ''}>${t("الأدمن بس")}</option>
              <option value="both" ${cfg.alert_audience === 'both' ? 'selected' : ''}>${t("الأدمن والموظف نفسه")}</option>
            </select>
          </label>
          <button class="btn btn-primary" type="submit">${t("حفظ إعدادات الأدمن")}</button>
        </form>`;
      $('#adminCfgForm').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/api/admin/settings', { method: 'POST', body: { default_radius: Number(fd.get('default_radius')), alert_audience: fd.get('alert_audience') } });
          await api('/api/admin/settings', { method: 'POST', body: { schedule_defaults: { start: fd.get('sched_start'), end: fd.get('sched_end'), days: fd.getAll('sched_day').map(Number) } } });
          toast(t("تم الحفظ"));
        } catch (err) { toast(err.message, 'error'); }
      };
    } catch (e) { adminCard.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
}

function workAreaFormHtml(areas) {
  const d = areas.default_area;
  return `
    <form id="areaForm" class="form-grid" style="margin-top:10px">
      <label class="field"><span>${t("لمين؟")}</span>
        <select name="user_id">
          <option value="">${t("النطاق الافتراضي لكل الموظفين")}</option>
          ${areas.users.filter((u) => u.active).map((u) => `<option value="${u.id}">${esc(u.name)}${u.override ? t(" (مخصص)") : ''}</option>`).join('')}
        </select>
      </label>
      <div style="display:flex;gap:8px">
        <label class="field" style="flex:1"><span>${t("خط العرض")}</span><input name="lat" inputmode="decimal" value="${d ? d.lat : ''}" required /></label>
        <label class="field" style="flex:1"><span>${t("خط الطول")}</span><input name="lng" inputmode="decimal" value="${d ? d.lng : ''}" required /></label>
      </div>
      <label class="field"><span>${t("نصف القطر (متر)")}</span><input name="radius_m" inputmode="numeric" value="${d ? d.radius_m : areas.default_radius}" required /></label>
      <button type="button" class="btn btn-outline" id="useMyLocation">${t("استخدم موقعي الحالي")}</button>
      <button type="submit" class="btn btn-primary">${t("حفظ النطاق")}</button>
    </form>
    <div class="geo-note" style="margin-top:8px">${t("لما الموظف يخرج بره النطاق، الأدمن بيوصله إشعار جوه التطبيق بعد فترة سماح دقيقة تقريبًا عشان قراءة GPS واحدة مش دقيقة متعملش إنذار كاذب.")}</div>`;
}

function bindWorkAreaForm(root, areas) {
  const form = root.querySelector('#areaForm');
  if (!form) return;
  root.querySelector('#useMyLocation').onclick = async () => {
    try {
      const geo = await getPosition();
      form.lat.value = geo.lat;
      form.lng.value = geo.lng;
      toast(t("تم جلب موقعك الحالي"));
    } catch (err) { toast(err.message, 'error'); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      await api('/api/admin/work-areas', {
        method: 'POST',
        body: { user_id: fd.get('user_id') || null, lat: Number(fd.get('lat')), lng: Number(fd.get('lng')), radius_m: Number(fd.get('radius_m')) },
      });
      toast(t("تم حفظ النطاق"));
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
}



/* ---------------- رسم مسار الموظف على الخريطة ---------------- */
function drawPathMap(elId, path) {
  const el = document.getElementById(elId);
  if (!el || !window.L || !path.points || !path.points.length) {
    if (el) el.innerHTML = `<div class="empty">${t("مفيش نقاط موقع للرسم.")}</div>`;
    return;
  }
  const pts = path.points.map((p) => [p.lat, p.lng]);
  const map = L.map(elId, { attributionControl: false }).setView(pts[pts.length - 1], 16);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
  (path.zones || []).forEach((z) => L.circle([z.lat, z.lng], { radius: z.radius_m, color: '#0f766e', fillOpacity: 0.1 }).addTo(map));
  L.polyline(pts, { color: '#1d4ed8', weight: 3, opacity: 0.85 }).addTo(map);
  L.circleMarker(pts[0], { radius: 6, color: '#0f766e', fillColor: '#0f766e', fillOpacity: 1 }).addTo(map).bindTooltip(t("البداية"));
  L.circleMarker(pts[pts.length - 1], { radius: 6, color: '#dc2626', fillColor: '#dc2626', fillOpacity: 1 }).addTo(map)
    .bindTooltip(`${t("آخر موقع")} · ${path.points[path.points.length - 1].time}`);
  map.fitBounds(pts.length > 1 ? pts : [pts[0], pts[0]], { padding: [20, 20] });
  setTimeout(() => map.invalidateSize(), 200);
}

/* ---------------- أماكن العمل على الخريطة ---------------- */
let zoneMap = null;
let zoneMarker = null;
let zoneCircle = null;

async function renderZones(card) {
  const data = await api('/api/admin/zones').catch((err) => ({ error: err.message }));
  if (data.error) { card.innerHTML = `<div class="empty">${esc(data.error)}</div>`; return; }
  const zones = data.zones || [];
  const center = zones[0] || data.default_area || { lat: 31.2001, lng: 29.9187, radius_m: 100 };

  card.innerHTML = `
    <div class="card-title"><h2>${t("أماكن العمل المسموحة")}</h2><span class="sub">${zones.length} ${t("مكان")}</span></div>
    <p class="geo-note" style="text-align:right;margin:0 0 10px">${t("دوس على الخريطة أو اسحب الدبوس لتحديد المكان، وحدد النطاق (٢٠–١٢٠ متر). التسجيل بيترفض لو الموظف بره كل الأماكن دي.")}</p>
    <div id="zoneMap" class="zone-map"></div>
    <form id="zoneForm" class="form-grid" style="margin-top:12px">
      <label class="field"><span>${t("اسم المكان")}</span><input name="name" value="${esc(zones.length ? t("مكان") + ' ' + (zones.length + 1) : t("المقر"))}" maxlength="60" /></label>
      <label class="field"><span>${t("نصف القطر")}: <b id="zoneRadiusVal">${center.radius_m || 100}</b> ${t("متر")}</span>
        <input type="range" id="zoneRadius" name="radius_m" min="20" max="120" step="5" value="${Math.min(120, center.radius_m || 100)}" /></label>
      <div class="btn-row">
        <button class="btn btn-primary" type="submit">${t("إضافة المكان ده")}</button>
        <button class="btn btn-ghost" type="button" id="zoneHere">${t("استخدم موقعي الحالي")}</button>
      </div>
    </form>
    <div id="zoneList">${zones.map((z) => `
      <div class="row-item">
        <div class="grow">
          <div class="t1">${esc(z.name)}</div>
          <div class="t2">${z.radius_m} ${t("متر")} · ${z.lat.toFixed(5)}, ${z.lng.toFixed(5)}</div>
        </div>
        <button class="btn btn-ghost btn-sm" data-zone-del="${z.id}">${t("حذف")}</button>
      </div>`).join('') || `<div class="empty">${t("مفيش أماكن مسجّلة — التسجيل شغال من غير تحقق مكان لحد ما تضيف مكان.")}</div>`}
    </div>`;

  if (!window.L) {
    document.getElementById('zoneMap').innerHTML = `<div class="empty">${t("الخريطة مش متاحة دلوقتي (محتاجة إنترنت).")}</div>`;
  } else {
    zoneMap = L.map('zoneMap', { zoomControl: true, attributionControl: false }).setView([center.lat, center.lng], 16);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(zoneMap);
    zones.forEach((z) => L.circle([z.lat, z.lng], { radius: z.radius_m, color: '#0f766e', fillOpacity: 0.12 }).addTo(zoneMap));
    zoneCircle = L.circle([center.lat, center.lng], { radius: Math.min(120, center.radius_m || 100), color: '#dc2626', fillOpacity: 0.15 }).addTo(zoneMap);
    zoneMarker = L.marker([center.lat, center.lng], { draggable: true }).addTo(zoneMap);
    zoneMarker.on('drag', () => { const p = zoneMarker.getLatLng(); zoneCircle.setLatLng(p); });
    zoneMap.on('click', (e) => { zoneMarker.setLatLng(e.latlng); zoneCircle.setLatLng(e.latlng); });
    setTimeout(() => zoneMap.invalidateSize(), 200);
  }

  const radiusEl = $('#zoneRadius');
  radiusEl.oninput = () => {
    $('#zoneRadiusVal').textContent = radiusEl.value;
    if (zoneCircle) zoneCircle.setRadius(Number(radiusEl.value));
  };

  $('#zoneHere').onclick = () => {
    if (!navigator.geolocation) return toast(t("المتصفح مش بيدعم تحديد الموقع."), 'error');
    navigator.geolocation.getCurrentPosition((pos) => {
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      if (zoneMarker) { zoneMarker.setLatLng(p); zoneCircle.setLatLng(p); zoneMap.setView(p, 17); }
    }, () => toast(t("مش قادرين نحدد مكانك."), 'error'), { enableHighAccuracy: true, timeout: 12000 });
  };

  $('#zoneForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!zoneMarker) return toast(t("الخريطة مش جاهزة."), 'error');
    const p = zoneMarker.getLatLng();
    try {
      await api('/api/admin/zones', { method: 'POST', body: { name: e.target.elements.name.value, lat: p.lat, lng: p.lng, radius_m: Number(radiusEl.value) } });
      toast(t("تمت إضافة المكان"));
      renderZones(card);
    } catch (err) { toast(err.message, 'error'); }
  };

  card.querySelectorAll('[data-zone-del]').forEach((b) => {
    b.onclick = async () => {
      if (!window.confirm(t("تحذف المكان ده؟"))) return;
      try { await api(`/api/admin/zones/${b.dataset.zoneDel}`, { method: 'DELETE' }); toast(t("تم الحذف")); renderZones(card); }
      catch (err) { toast(err.message, 'error'); }
    };
  });
}

/* ---------------- التقارير ---------------- */
function statusLabel(status) {
  const map = {
    present: t("حاضر"),
    open: t("من غير انصراف"),
    absent: t("غائب"),
    leave: t("إجازة"),
    weekend: t("راحة أسبوعية"),
    pending: t("لسه مسجّلش"),
  };
  return map[status] || status;
}

function statusClass(status) {
  if (status === 'present') return 'pill';
  if (status === 'open') return 'pill blue';
  if (status === 'absent') return 'pill red';
  if (status === 'leave') return 'pill blue';
  return 'pill grey';
}

async function adminReport(body) {
  if (!state.reportMonth) state.reportMonth = monthNow();
  const data = await api(`/api/admin/report?user_id=${state.reportUser || 0}&month=${state.reportMonth}`).catch((err) => ({ error: err.message }));
  if (!body.isConnected) return;
  if (data.error) {
    const employees = (await api('/api/admin/employees')).rows;
    state.reportUser = (employees.find((u) => u.active) || employees[0] || {}).id;
    if (state.reportUser) return adminReport(body);
    body.innerHTML = `<div class="empty">${esc(data.error)}</div>`;
    return;
  }
  if (!state.reportUser) state.reportUser = data.user.id;
  const s = data.summary;
  const rows = data.days.map((d) => `
    <tr class="${d.work_day ? '' : 'weekend-row'}">
      <td>${d.date}<div class="sub" style="font-size:10.5px">${new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(new Date(`${d.date}T12:00:00Z`))}</div></td>
      <td><span class="${statusClass(d.status)}"><span class="dot"></span>${esc(statusLabel(d.status))}</span></td>
      <td>${d.check_in || '—'}</td>
      <td>${d.check_out || '—'}</td>
      <td>${d.net_hours == null ? '—' : fmtHours(d.net_hours)}</td>
      <td>${d.late_minutes || '—'}</td>
      <td>${d.overtime_approved ? '✓' : ''}</td>
    </tr>`).join('');

  body.innerHTML = `
    <div class="report-controls">
      <label class="field"><span>${t("الموظف")}</span>
        <select id="repUser">
          ${data.employees.map((e) => `<option value="${e.id}" ${e.id === data.user.id ? 'selected' : ''}>${esc(e.name)}${e.active ? '' : t(" · موقوف")}</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>${t("الشهر")}</span>
        <input type="month" id="repMonth" value="${data.month}" />
      </label>
    </div>
    <div style="display:flex;gap:8px;margin:10px 0 12px;flex-wrap:wrap">
      <a class="btn btn-outline" style="flex:1;text-align:center;text-decoration:none" id="repExcel" href="/api/admin/report.xlsx?user_id=${data.user.id}&month=${data.month}">${t("تصدير Excel")}</a>
      <button class="btn btn-outline" style="flex:1" id="repPdf">${t("تصدير PDF")}</button>
    </div>
    <div id="printArea">
      <div class="report-head">
        <h2>${t("كشف شهري")} — ${esc(data.user.name)}</h2>
        <div class="sub">${esc(data.user.employee_code || '')} · ${data.month}</div>
      </div>
      <div class="report-summary">
        <div><b>${s.present_days}</b><span>${t("أيام الحضور")}</span></div>
        <div><b>${s.absent_days}</b><span>${t("أيام الغياب")}</span></div>
        <div><b>${s.leave_days}</b><span>${t("أيام الإجازة")}</span></div>
        <div><b>${s.late_days}</b><span>${t("أيام التأخير")}</span></div>
        <div><b>${fmtHours(s.net_hours)}</b><span>${t("صافي الساعات")}</span></div>
        <div><b>${fmtHours(s.overtime_approved_hours)}</b><span>${t("إجمالي الشهر")}</span></div>
      </div>
      <table class="report-table">
        <thead><tr>
          <th>${t("اليوم")}</th><th>${t("الحالة")}</th><th>${t("حضور")}</th><th>${t("انصراف")}</th>
          <th>${t("صافي الساعات")}</th><th>${t("تأخير (دقيقة)")}</th><th>${t("إضافي")}</th>
        </tr></thead>
        <tbody>${rows || `<tr><td colspan="7" class="empty">${t("مفيش بيانات للشهر ده.")}</td></tr>`}</tbody>
      </table>
    </div>`;

  $('#repUser').onchange = (e) => { state.reportUser = Number(e.target.value); render(); };
  $('#repMonth').onchange = (e) => { state.reportMonth = e.target.value || monthNow(); render(); };
  $('#repPdf').onclick = () => window.print();
}




/* ---------------- أجهزة الحساب ---------------- */
function shortWhen(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(locale(), { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: TZ }).format(d);
}

function deviceBlock(user, all) {
  if (!can('admin.devices.manage')) return '';
  const list = all.filter((d) => d.user_id === user.id);
  if (!list.length) return `<div class="device-box"><span class="inline-note">${t("مفيش أجهزة مسجّلة لسه.")}</span></div>`;
  const many = list.length > 1;
  const rows = list.map((d) => `
    <div class="device-row">
      <div class="grow">
        <div class="device-name">${esc(d.label || 'جهاز')}
          ${d.bound ? `<span class="pill"><span class="dot"></span>${t("مربوط")}</span>` : `<span class="pill grey"><span class="dot"></span>${d.status === 'rejected' ? t("مرفوض") : t("مستني موافقة")}</span>`}
        </div>
        <div class="device-meta">${t("أول استخدام")}: ${shortWhen(d.first_seen_at)} · ${t("آخر استخدام")}: ${shortWhen(d.last_seen_at)}</div>
      </div>
      <div class="btn-row">
        ${!d.bound && d.status !== 'rejected' ? `<button class="btn btn-primary btn-sm" data-dev="${d.id}" data-act="approve">${t("موافقة")}</button>` : ''}
        ${!d.bound && d.status !== 'rejected' ? `<button class="btn btn-ghost btn-sm" data-dev="${d.id}" data-act="reject">${t("رفض")}</button>` : ''}
        ${d.bound ? `<button class="btn btn-ghost btn-sm" data-dev="${d.id}" data-act="unbind">${t("فك الربط")}</button>` : ''}
      </div>
    </div>`).join('');
  return `
    <div class="device-box">
      <div class="device-head">
        <b>${t("الأجهزة")} (${list.length})</b>
        ${many ? `<span class="pill amber"><span class="dot"></span>${t("الحساب فاتح على أكتر من جهاز")}</span>` : ''}
      </div>
      ${rows}
    </div>`;
}



/* ---------------- محادثات الموظفين ---------------- */
async function adminChat(body) {
  const threads = await api('/api/admin/chat/threads').catch((err) => ({ error: err.message }));
  if (threads.error) { body.innerHTML = `<div class="empty">${esc(threads.error)}</div>`; return; }
  if (!body.isConnected) return;
  const openId = state.chatUser || (threads.threads[0] && threads.threads[0].user_id) || null;
  state.chatUser = openId;
  let msgs = [];
  if (openId) {
    const data = await api(`/api/admin/chat/${openId}`).catch(() => ({ messages: [] }));
    msgs = data.messages || [];
  }
  body.innerHTML = `
    <div class="section-label">${t("المحادثات")}</div>
    <div class="chat-threads">
      ${threads.threads.map((t2) => `
        <button class="chat-thread ${t2.user_id === openId ? 'active' : ''}" data-thread="${t2.user_id}">
          <span class="grow"><b>${esc(t2.name)}</b><span class="t2">${esc((t2.last_body || '').slice(0, 40))}</span></span>
          ${t2.unread ? `<span class="pill red"><span class="dot"></span>${t2.unread}</span>` : ''}
        </button>`).join('') || `<div class="empty">${t("مفيش محادثات لسه.")}</div>`}
    </div>
    ${openId ? `
      <div class="chat-box" id="adminChatBox">
        ${msgs.length ? msgs.map((m) => `
          <div class="chat-msg ${m.admin ? 'me' : 'them'}">
            <div class="chat-body">${esc(m.body)}</div>
            <div class="chat-meta">${esc(m.from)} · ${shortWhen(m.at)}</div>
          </div>`).join('') : `<div class="empty">${t("مفيش رسائل في المحادثة دي.")}</div>`}
      </div>
      <form id="adminChatForm" class="chat-form">
        <input name="body" placeholder="${t("اكتب ردك…")}" maxlength="2000" required />
        <button class="btn btn-primary btn-sm" type="submit">${t("رد")}</button>
      </form>` : ''}`;

  body.querySelectorAll('[data-thread]').forEach((b) => {
    b.onclick = () => { state.chatUser = Number(b.dataset.thread); render(); };
  });
  const form = $('#adminChatForm');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const input = form.elements.body;
      if (!input.value.trim()) return;
      try {
        await api(`/api/admin/chat/${openId}`, { method: 'POST', body: { body: input.value } });
        input.value = '';
        adminChat(body);
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  const box = $('#adminChatBox');
  if (box) box.scrollTop = box.scrollHeight;
}

/* ---------------- ملاحظات وإعلانات ---------------- */
async function adminNotes(body) {
  const data = await api('/api/admin/notes').catch((err) => ({ error: err.message }));
  if (data.error) { body.innerHTML = `<div class="empty">${esc(data.error)}</div>`; return; }
  if (!body.isConnected) return;
  body.innerHTML = `
    <p class="geo-note" style="text-align:right;margin:0 0 10px">${t("اكتب ملاحظة لحساب معين، أو إعلان لكل الموظفين. بتوصل كإشعار جوه التطبيق وبتتسجل في سجل التدقيق.")}</p>
    <form id="noteForm" class="form-grid">
      <label class="field"><span>${t("لمين؟")}</span>
        <select name="to_id">
          <option value="">${t("كل الموظفين (إعلان)")}</option>
          ${data.users.filter((u) => u.active).map((u) => `<option value="${u.id}">${esc(u.name)} · ${esc(u.role)}</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>${t("النص")}</span><textarea name="body" rows="3" maxlength="2000" required></textarea></label>
      <button class="btn btn-primary" type="submit">${t("إرسال")}</button>
    </form>
    <div class="section-label">${t("آخر الملاحظات")}</div>
    ${data.notes.map((n) => `
      <div class="req-card">
        <div class="head">
          <span class="who">${esc(n.to_name || t("كل الموظفين"))}</span>
          <span class="pill ${n.to_id ? '' : 'blue'}"><span class="dot"></span>${n.to_id ? t("خاصة") : t("إعلان")}</span>
        </div>
        <div class="reason">${esc(n.body)}</div>
        <div class="meta">${esc(n.from)} · ${shortWhen(n.at)} · ${n.read ? t("اتقريت") : t("لسه متقراتش")}</div>
        <div class="actions" style="margin-top:8px">
          <button class="btn btn-ghost btn-sm" data-note-del="${n.id}">${t("حذف")}</button>
        </div>
      </div>`).join('') || `<div class="empty">${t("مفيش ملاحظات لسه.")}</div>`}`;

  $('#noteForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/api/admin/notes', { method: 'POST', body: { to_id: f.elements.to_id.value || null, body: f.elements.body.value } });
      toast(t("تم الإرسال"));
      adminNotes(body);
    } catch (err) { toast(err.message, 'error'); }
  };
  body.querySelectorAll('[data-note-del]').forEach((b) => {
    b.onclick = async () => {
      if (!window.confirm(t("تحذف الرسالة دي؟"))) return;
      try { await api(`/api/admin/notes/${b.dataset.noteDel}`, { method: 'DELETE' }); toast(t("تم الحذف")); adminNotes(body); }
      catch (err) { toast(err.message, 'error'); }
    };
  });
}

/* ---------------- مراجعة اليوم ---------------- */
const DAY_TYPE_LABEL = {
  attendance: ['حضور', 'ok'],
  leave: ['إجازة', 'blue'],
  correction: ['تصحيح', 'amber'],
  absence: ['غياب', 'red'],
};

async function adminDay(body) {
  if (!state.dayDate) state.dayDate = dayKeyToday();
  const data = await api(`/api/admin/day?date=${state.dayDate}`).catch((err) => ({ error: err.message }));
  if (!data.error && !body.isConnected) return;
  if (data.error) { body.innerHTML = `<div class="empty">${esc(data.error)}</div>`; return; }

  const items = data.items.map((it) => {
    const meta = DAY_TYPE_LABEL[it.type] || [it.type, 'grey'];
    const decided = it.decision && !it.changed;
    const badge = it.changed ? `<span class="pill amber"><span class="dot"></span>${t("اتغيّر بعد المراجعة")}</span>`
      : it.decision === 'approved' ? `<span class="pill"><span class="dot"></span>${t("معتمد")}</span>`
        : it.decision === 'rejected' ? `<span class="pill red"><span class="dot"></span>${t("مرفوض")}</span>`
          : `<span class="pill grey"><span class="dot"></span>${t("مستني مراجعة")}</span>`;
    return `
      <div class="req-card">
        <div class="head">
          <span class="who">${esc(it.user_name)} ${(data.online_ids || []).includes(it.user_id) ? onlineBadge(true) : ''}</span>
          <span class="pill ${meta[1]}"><span class="dot"></span>${t(meta[0])}</span>
        </div>
        <div class="meta">${esc(I18N.getLang() === 'en' ? it.detail_en : it.detail_ar)}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px">
          ${badge}
          <div class="actions">
            <button class="btn btn-ghost btn-sm" data-day="${esc(it.key)}" data-status="rejected" ${decided && it.decision === 'rejected' ? 'disabled' : ''}>${t("رفض")}</button>
            <button class="btn btn-primary btn-sm" data-day="${esc(it.key)}" data-status="approved" ${decided && it.decision === 'approved' ? 'disabled' : ''}>${t("اعتماد")}</button>
          </div>
        </div>
      </div>`;
  }).join('');

  body.innerHTML = `
    <div class="report-controls">
      <label class="field"><span>${t("اليوم")}</span><input type="date" id="dayDate" value="${data.date}" /></label>
    </div>
    <div class="report-summary" style="margin-top:12px">
      <div><b>${data.counts.total}</b><span>${t("كل البنود")}</span></div>
      <div><b>${data.counts.pending}</b><span>${t("مستني مراجعة")}</span></div>
      <div><b>${data.counts.approved}</b><span>${t("معتمد")}</span></div>
      <div><b>${data.counts.rejected}</b><span>${t("مرفوض")}</span></div>
    </div>
    <button class="btn btn-primary" id="dayApproveAll" style="margin-bottom:12px">${t("اعتماد الكل")}</button>
    <div>${items || `<div class="empty">${t("مفيش حركة في اليوم ده.")}</div>`}</div>`;

  $('#dayDate').onchange = (e) => { state.dayDate = e.target.value; render(); };
  const allBtn = $('#dayApproveAll');
  if (allBtn) {
    allBtn.onclick = async () => {
      allBtn.disabled = true;
      try {
        await api('/api/admin/day/approve-all', { method: 'POST', body: { date: state.dayDate } });
        toast(t("تم اعتماد اليوم"));
        render();
      } catch (err) { toast(err.message, 'error'); allBtn.disabled = false; }
    };
  }
  body.querySelectorAll('[data-day]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api('/api/admin/day/decide', { method: 'POST', body: { date: state.dayDate, key: b.dataset.day, status: b.dataset.status } });
        render();
      } catch (err) { toast(err.message, 'error'); b.disabled = false; }
    };
  });
}

/* ---------------- سجل التدقيق ---------------- */
const AUDIT_GROUP_LABELS = {
  all: 'الكل', user: 'الحسابات', permission: 'الصلاحيات', password: 'كلمة المرور', settings: 'الإعدادات',
};
const AUDIT_ACTION = {
  'user.create': ['إنشاء حساب', 'ok'],
  'user.delete': ['حذف حساب', 'red'],
  'user.role_change': ['تغيير دور', 'amber'],
  'user.enable': ['تفعيل حساب', 'ok'],
  'user.disable': ['إيقاف حساب', 'red'],
  'user.password_reset': ['تعيين كلمة مرور', 'amber'],
  'user.update': ['تعديل بيانات', 'grey'],
  'permission.grant': ['منح صلاحية', 'ok'],
  'permission.revoke': ['سحب صلاحية', 'red'],
  'password.change_self': ['تغيير كلمة المرور', 'grey'],
  'settings.update': ['تعديل إعدادات', 'blue'],
};

function auditWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = new Intl.DateTimeFormat(locale(), { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ }).format(d);
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(d);
  return { date, time };
}

async function adminAudit(body) {
  if (!state.auditGroup) state.auditGroup = 'all';
  if (!state.auditQ) state.auditQ = '';
  if (!state.auditPage) state.auditPage = 0;
  const perPage = 40;
  const qs = new URLSearchParams({ group: state.auditGroup, q: state.auditQ, limit: String(perPage), offset: String(state.auditPage * perPage) });
  const data = await api(`/api/admin/audit?${qs.toString()}`).catch((err) => ({ error: err.message }));
  if (!body.isConnected) return;
  if (data.error) { body.innerHTML = `<div class="empty">${esc(data.error)}</div>`; return; }

  const rows = data.rows.map((r) => {
    const meta = AUDIT_ACTION[r.action] || [r.action, 'grey'];
    const when = auditWhen(r.at);
    const text = I18N.getLang() === 'en' ? r.summary_en : r.summary_ar;
    return `
      <div class="audit-row">
        <div class="audit-top">
          <span class="pill ${meta[1]}"><span class="dot"></span>${t(meta[0])}</span>
          <span class="audit-when">${esc(when.date)} · ${esc(when.time)}</span>
        </div>
        <div class="audit-text">${esc(text)}</div>
        <div class="audit-by">${t("بواسطة")} <b>${esc(r.actor)}</b>${r.actor_username && r.actor_username !== 'system' ? ` · ${esc(r.actor_username)}` : ''}</div>
      </div>`;
  }).join('');

  const groups = [{ group: 'all', count: data.groups.reduce((n, g) => n + g.count, 0) }]
    .concat(data.groups.filter((g) => AUDIT_GROUP_LABELS[g.group]));
  const pages = Math.max(1, Math.ceil(data.total / perPage));

  body.innerHTML = `
    <p class="geo-note" style="text-align:right;margin:0 0 10px">${t("كل تغيير إداري بيتسجل هنا تلقائيًا: مين عمله وإمتى. السجل مش بيتمسح حتى لو الحساب اتحذف.")}</p>
    <div class="audit-filters">
      <input id="auditQ" class="audit-search" placeholder="${t("دوّر باسم أو بتفصيلة…")}" value="${esc(state.auditQ)}" />
      <select id="auditGroup">
        ${groups.map((g) => `<option value="${esc(g.group)}" ${state.auditGroup === g.group ? 'selected' : ''}>${t(AUDIT_GROUP_LABELS[g.group] || g.group)} (${g.count})</option>`).join('')}
      </select>
    </div>
    <div class="audit-list">${rows || `<div class="empty">${t("مفيش أحداث مطابقة.")}</div>`}</div>
    <div class="audit-pager">
      <span>${data.total} ${t("حدث")}</span>
      <div style="display:flex;gap:8px">
        <button class="btn btn-outline btn-sm" id="auditPrev" ${state.auditPage === 0 ? 'disabled' : ''}>${t("الأحدث")}</button>
        <button class="btn btn-outline btn-sm" id="auditNext" ${state.auditPage + 1 >= pages ? 'disabled' : ''}>${t("الأقدم")}</button>
      </div>
    </div>`;

  $('#auditGroup').onchange = (e) => { state.auditGroup = e.target.value; state.auditPage = 0; render(); };
  $('#auditPrev').onclick = () => { state.auditPage = Math.max(0, state.auditPage - 1); render(); };
  $('#auditNext').onclick = () => { state.auditPage += 1; render(); };
  let timer = null;
  $('#auditQ').oninput = (e) => {
    clearTimeout(timer);
    const v = e.target.value;
    timer = setTimeout(() => { state.auditQ = v; state.auditPage = 0; render(); }, 400);
  };
}


/* ---------------- إعدادات التنبيهات ---------------- */
async function adminConfig(body) {
  const cfg = await api('/api/admin/settings').catch((err) => ({ error: err.message }));
  if (!body.isConnected) return;
  if (cfg.error) { body.innerHTML = `<div class="empty">${esc(cfg.error)}</div>`; return; }
  body.innerHTML = `
    <p class="geo-note" style="text-align:right;margin:0 0 10px">${t("التنبيهات دي بتوصل للمشرفين والأدمن اللي عندهم صلاحية عرض سجلات الجميع، مرة واحدة لكل موظف في اليوم.")}</p>
    <form id="alertCfgForm" class="form-grid">
      <label class="perm-row" style="border:1px solid var(--line);border-radius:12px;padding:10px">
        <input type="checkbox" name="enabled" ${cfg.enabled ? 'checked' : ''} />
        <span><span class="perm-label">${t("تنبيه لو الموظف لسه مسجّلش حضور")}</span>
        <span class="perm-desc">${t("بيتبعت للمشرفين بعد الوقت اللي تحطه.")}</span></span>
      </label>
      <label class="field"><span>${t("وقت التنبيه")}</span><input type="time" name="no_checkin_time" value="${esc(cfg.no_checkin_time)}" required /></label>
      <label class="perm-row" style="border:1px solid var(--line);border-radius:12px;padding:10px">
        <input type="checkbox" name="late_enabled" ${cfg.late_enabled ? 'checked' : ''} />
        <span><span class="perm-label">${t("تنبيه لو الموظف اتأخر")}</span>
        <span class="perm-desc">${t("بيتبعت أول ما يتسجل حضور متأخر أكتر من الحد.")}</span></span>
      </label>
      <label class="field"><span>${t("حد التأخير (دقيقة)")}</span><input name="late_after_min" inputmode="numeric" value="${cfg.late_after_min}" required /></label>
      <button class="btn btn-primary" type="submit">${t("حفظ الإعدادات")}</button>
    </form>

    <div class="card-title" style="margin-top:18px"><h2>${t("مواعيد العمل الافتراضية")}</h2></div>
    <p class="geo-note" style="text-align:right;margin:0 0 10px">${t("دي المواعيد اللي بتطبق على أي حساب مش متحدد له مواعيد خاصة من شاشة الموظفين.")}</p>
    <form id="schedDefaultsForm" class="form-grid">
      <div class="two-col">
        <label class="field"><span>${t("بداية العمل الافتراضية")}</span><input type="time" name="start" value="${esc(((cfg.schedule_defaults || {}).start) || '09:00')}" required /></label>
        <label class="field"><span>${t("نهاية العمل الافتراضية")}</span><input type="time" name="end" value="${esc(((cfg.schedule_defaults || {}).end) || '17:00')}" required /></label>
      </div>
      <div class="sched-days">
        ${DAY_KEYS.map((d) => `<label class="sched-day"><input type="checkbox" name="day" value="${d}" ${(((cfg.schedule_defaults || {}).days) || [0,1,2,3,4]).includes(d) ? 'checked' : ''} /><span>${dayName(d)}</span></label>`).join('')}
      </div>
      <button class="btn btn-primary" type="submit">${t("حفظ المواعيد الافتراضية")}</button>
    </form>`;

  const schedForm = $('#schedDefaultsForm');
  if (schedForm) schedForm.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/admin/settings', { method: 'POST', body: { schedule_defaults: { start: fd.get('start'), end: fd.get('end'), days: fd.getAll('day').map(Number) } } });
      toast(t("تم حفظ المواعيد"));
    } catch (err) { toast(err.message, 'error'); }
  };

  const alertForm = $('#alertCfgForm');
  if (alertForm) alertForm.onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/api/admin/settings', {
        method: 'POST',
        body: {
          alerts: {
            enabled: f.elements.enabled.checked,
            no_checkin_time: f.elements.no_checkin_time.value,
            late_enabled: f.elements.late_enabled.checked,
            late_after_min: Number(f.elements.late_after_min.value),
          },
        },
      });
      toast(t("تم حفظ الإعدادات"));
    } catch (err) { toast(err.message, 'error'); }
  };
}

/* ---------------- router ---------------- */
const VIEWS = {
  today: viewToday, history: viewHistory, leave: viewLeave,
  notifications: viewNotifications, profile: viewProfile, settings: viewSettings, admin: viewAdmin,
};
const LOADERS = {
  today: loadToday, history: loadHistory, leave: loadLeave,
  notifications: loadNotifications, profile: loadProfile, settings: loadSettings, admin: loadAdmin,
};

async function render() {
  clearInterval(state.clockTimer);
  // إلغاء أي طلب من الشاشة اللي فاتت عشان ما يعلّقش التنقل
  if (screenAbort) screenAbort.abort();
  screenAbort = new AbortController();
  const view = $('#view');
  const banner = state.me && state.me.must_change_password ? `
    <div class="temp-banner" role="status">
      <span>${t("لسه على الباسورد المؤقت — غيّره دلوقتي.")}</span>
      <button class="btn btn-sm btn-outline" id="goChangePw">${t("تغيير الباسورد")}</button>
    </div>` : '';
  try {
    view.innerHTML = banner + VIEWS[state.tab]();
  } catch (err) {
    view.innerHTML = banner + `<div class="card"><div class="empty">${t("مش قادرين نفتح الشاشة دي. جرّب تاني.")}</div></div>`;
  }
  $('#nav').innerHTML = navHtml();
  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.onclick = () => { state.tab = b.dataset.tab; render(); };
  });
  const goPw = $('#goChangePw');
  if (goPw) goPw.onclick = () => { state.tab = 'settings'; render(); };
  $('#topDate').textContent = dayLabel(dayKeyToday());
  $('#userName').textContent = state.me.name;
  $('#avatar').textContent = state.me.name.trim().charAt(0);
  const firstName = String(state.me.name || '').trim().split(/\s+/)[0] || '';
  $('#greeting').textContent = t("أهلاً {1}", { p1: firstName });
  if (state.tab === 'today') startClock();
  const loading = LOADERS[state.tab]();
  // سقف زمني لتحميل الشاشة: مهما حصل، الواجهة ما تفضلش مقفولة
  const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), 15000));
  try {
    const result = await Promise.race([loading, timeout]);
    if (result === 'timeout') toast(t("الشاشة بتاخد وقت طويل — جرّب تحديث لو البيانات ما ظهرتش."), 'error');
  } catch (err) {
    if (!/aborted|abort/i.test(String(err && err.message))) toast(err.message, 'error');
  }
}

function startClock() {
  const timeEl = $('#clockTime');
  const dateEl = $('#clockDate');
  const tick = () => {
    const now = new Date();
    timeEl.textContent = now.toLocaleTimeString('en-US', { timeZone: TZ, hour12: true });
    dateEl.textContent = new Intl.DateTimeFormat(locale(), {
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
  if (user && user.lang && user.lang !== I18N.getLang()) {
    I18N.setLang(user.lang);
    applyStaticI18n();
  }
  state.me = user;
  if (user.theme) applyTheme(user.theme);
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

/* ---------------- نصوص ثابتة (شاشة الدخول والعنوان) ---------------- */
function applyStaticI18n() {
  const en = I18N.getLang() === 'en';
  document.title = en ? 'Workforce Attendance' : 'تطبيق الحضور';
  const set = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  set('#appTitle', en ? 'Workforce Attendance' : 'تطبيق الحضور');
  set('#appSubtitle', t('تسجيل الحضور والانصراف'));
  set('#lblUsername', t('اسم المستخدم'));
  set('#lblPassword', t('كلمة المرور'));
  set('#loginBtn', t('دخول'));
  document.querySelectorAll('.auth-lang .lang-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.lang === I18N.getLang());
    b.onclick = () => { I18N.setLang(b.dataset.lang); applyStaticI18n(); };
  });
}

/* ---------------- PWA + تحديث إجباري ---------------- */
let currentBuild = null;
let reloading = false;

function showUpdating() {
  let el = document.getElementById('updateOverlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'updateOverlay';
    el.className = 'update-overlay';
    el.innerHTML = '<div class="update-box"><div class="spinner"></div><b>بيتم التحديث…</b><span>بنحمّل آخر نسخة من التطبيق</span></div>';
    document.body.appendChild(el);
  }
}

function forceReload() {
  if (reloading) return;
  reloading = true;
  showUpdating();
  setTimeout(() => { window.location.reload(); }, 600);
}

async function checkBuild() {
  if (reloading) return;
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    const data = await res.json();
    if (!currentBuild) { currentBuild = data.build; return; }
    if (data.build && data.build !== currentBuild) forceReload();
  } catch (e) { /* أوفلاين: نكمل بالنسخة اللي عندنا */ }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
      // أول ما الـ SW الجديد ياخد السيطرة، بنعمل ريلود مرة واحدة عشان نشتغل على النسخة الجديدة
      navigator.serviceWorker.addEventListener('controllerchange', () => forceReload());
    }).catch(() => { /* مش مشكلة لو فشل */ });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkBuild();
  });
  setInterval(checkBuild, 120000);
}

(async function boot() {
  applyStaticI18n();
  bindLogin();
  checkBuild();
  try {
    const data = await api('/api/session');
    await showApp(data.user);
  } catch (e) {
    showLogin();
  }
})();
