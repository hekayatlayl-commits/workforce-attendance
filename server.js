'use strict';
const path = require('path');
const express = require('express');
const { db } = require('./src/db');
const { hashPassword, verifyPassword, newToken } = require('./src/auth');
const t = require('./src/time');
const { seed } = require('./src/seed');
const perms = require('./src/permissions');

const PORT = Number(process.env.PORT || 3000);
const WORK_START = process.env.WORK_START || '09:00';
const STANDARD_MIN = Number(process.env.STANDARD_HOURS || 8) * 60;
const SESSION_DAYS = 30;
const COOKIE = 'wa_session';

perms.ensureCatalog();
seed();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

// ---------- helpers ----------
const nowIso = () => new Date().toISOString();
const round1 = (n) => Math.round(n * 10) / 10;

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function publicUser(u) {
  return {
    id: u.id, name: u.name, username: u.username, role: u.role,
    employee_code: u.employee_code, job_title: u.job_title,
    department: u.department, email: u.email, phone: u.phone, active: !!u.active,
    permissions: perms.listFor(u.id),
  };
}

app.use((req, res, next) => {
  const token = parseCookies(req)[COOKIE];
  req.user = null;
  if (token) {
    const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > ?`).get(token, nowIso());
    if (row && row.active) req.user = row;
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'الجلسة منتهية، سجّل الدخول تاني.' });
  next();
}

function notify(userId, title, body) {
  db.prepare('INSERT INTO notifications (user_id, title, body, created_at) VALUES (?,?,?,?)')
    .run(userId, title, body || null, nowIso());
}

const LEAVE_TYPES = {
  annual: 'إجازة سنوية',
  sick: 'إجازة مرضية',
  unpaid: 'إجازة بدون راتب',
  emergency: 'إجازة طارئة',
};

function getRecord(userId, workDate) {
  return db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date = ?').get(userId, workDate);
}

function recordView(r) {
  if (!r) return null;
  const netMin = r.check_in_at && r.check_out_at ? t.minutesBetween(r.check_in_at, r.check_out_at) : null;
  return {
    id: r.id,
    work_date: r.work_date,
    check_in: r.check_in_at ? t.timeHM(new Date(r.check_in_at)) : null,
    check_out: r.check_out_at ? t.timeHM(new Date(r.check_out_at)) : null,
    net_hours: netMin === null ? null : round1(netMin / 60),
    late_minutes: r.check_in_at ? t.lateMinutes(r.check_in_at, WORK_START) : 0,
    overtime_approved: !!r.overtime_approved,
    status: !r.check_in_at ? 'absent' : (r.check_out_at ? 'present' : 'open'),
  };
}

function approvedLeaveDays(userId, month) {
  const rows = db.prepare(`SELECT start_date, end_date FROM leave_requests
    WHERE user_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?`)
    .all(userId, `${month}-31`, `${month}-01`);
  const set = new Set();
  for (const row of rows) {
    let day = row.start_date;
    let guard = 0;
    while (day <= row.end_date && guard < 400) {
      if (day.startsWith(month) && t.isWorkDay(day)) set.add(day);
      day = t.addDays(day, 1);
      guard += 1;
    }
  }
  return set;
}

function monthSummary(userId, month) {
  const rows = db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date LIKE ?').all(userId, `${month}-%`);
  const user = db.prepare('SELECT created_at FROM users WHERE id = ?').get(userId);
  const joined = user ? t.dayKey(new Date(user.created_at)) : `${month}-01`;
  const today = t.dayKey();
  const presentDates = new Set(rows.filter((r) => r.check_in_at).map((r) => r.work_date));
  const leaveSet = approvedLeaveDays(userId, month);

  let netMin = 0;
  let otMin = 0;
  let lateDays = 0;
  for (const r of rows) {
    if (!r.check_in_at) continue;
    if (r.check_out_at) {
      const nm = t.minutesBetween(r.check_in_at, r.check_out_at);
      netMin += nm;
      if (r.overtime_approved && nm > STANDARD_MIN) otMin += nm - STANDARD_MIN;
    }
    if (t.lateMinutes(r.check_in_at, WORK_START) > 0) lateDays += 1;
  }

  let absent = 0;
  for (const day of t.monthDays(month)) {
    if (day > today) break;
    if (day < joined) continue;
    if (!t.isWorkDay(day)) continue;
    if (presentDates.has(day) || leaveSet.has(day)) continue;
    absent += 1;
  }

  return {
    month,
    present_days: presentDates.size,
    absent_days: absent,
    leave_days: leaveSet.size,
    late_days: lateDays,
    net_hours: round1(netMin / 60),
    overtime_approved_hours: round1(otMin / 60),
  };
}

// ---------- auth ----------
const loginAttempts = new Map();
function tooManyAttempts(key) {
  const row = loginAttempts.get(key);
  if (!row) return false;
  if (Date.now() - row.first > 10 * 60 * 1000) { loginAttempts.delete(key); return false; }
  return row.count >= 8;
}
function noteFailedAttempt(key) {
  const row = loginAttempts.get(key) || { count: 0, first: Date.now() };
  row.count += 1;
  loginAttempts.set(key, row);
}

app.post('/api/login', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!username || !password) return res.status(400).json({ error: 'اكتب اسم المستخدم وكلمة المرور.' });
  const key = `${req.ip}|${username}`;
  if (tooManyAttempts(key)) return res.status(429).json({ error: 'محاولات كتير غلط. استنى ١٠ دقايق وجرّب تاني.' });

  const user = db.prepare('SELECT * FROM users WHERE lower(username) = ?').get(username);
  if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
    noteFailedAttempt(key);
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غلط.' });
  }
  loginAttempts.delete(key);
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)')
    .run(token, user.id, nowIso(), expires);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure,
    maxAge: SESSION_DAYS * 864e5, path: '/',
  });
  res.json({ user: publicUser(user) });
});

app.post('/api/logout', (req, res) => {
  const token = parseCookies(req)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user), server_time: nowIso() });
});

app.post('/api/change-password', requireAuth, (req, res) => {
  const current = String(req.body?.current_password || '');
  const next = String(req.body?.new_password || '');
  if (!verifyPassword(current, req.user.password_hash)) return res.status(400).json({ error: 'كلمة المرور الحالية غلط.' });
  if (next.length < 8) return res.status(400).json({ error: 'كلمة المرور الجديدة لازم ٨ حروف على الأقل.' });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(req.user.id, parseCookies(req)[COOKIE] || '');
  res.json({ ok: true });
});

// ---------- attendance (employee) ----------
app.get('/api/today', requireAuth, (req, res) => {
  const today = t.dayKey();
  const record = getRecord(req.user.id, today);
  const leave = db.prepare(`SELECT * FROM leave_requests WHERE user_id = ? AND status = 'approved'
    AND start_date <= ? AND end_date >= ?`).get(req.user.id, today, today);
  res.json({
    today,
    server_time: nowIso(),
    work_start: WORK_START,
    standard_hours: STANDARD_MIN / 60,
    record: recordView(record),
    on_leave: leave ? LEAVE_TYPES[leave.type] || leave.type : null,
    can_check_in: (!record || !record.check_in_at) && perms.has(req.user.id, 'attendance.check_in'),
    can_check_out: !!(record && record.check_in_at && !record.check_out_at) && perms.has(req.user.id, 'attendance.check_out'),
  });
});

function geoFrom(body) {
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  const accuracy = body?.accuracy == null ? null : Number(body.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, accuracy: Number.isFinite(accuracy) ? accuracy : null };
}

app.post('/api/check-in', perms.requirePerm('attendance.check_in'), (req, res) => {
  const geo = geoFrom(req.body);
  if (!geo) return res.status(400).json({ error: 'لازم نعرف مكانك وقت التسجيل. فعّل اللوكيشن واسمح للمتصفح.' });
  const today = t.dayKey();
  const existing = getRecord(req.user.id, today);
  if (existing && existing.check_in_at) return res.status(409).json({ error: 'أنت مسجّل حضور النهارده بالفعل.' });
  const at = nowIso();
  if (existing) {
    db.prepare(`UPDATE attendance SET check_in_at=?, check_in_lat=?, check_in_lng=?, check_in_accuracy=? WHERE id=?`)
      .run(at, geo.lat, geo.lng, geo.accuracy, existing.id);
  } else {
    db.prepare(`INSERT INTO attendance (user_id, work_date, check_in_at, check_in_lat, check_in_lng, check_in_accuracy)
      VALUES (?,?,?,?,?,?)`).run(req.user.id, today, at, geo.lat, geo.lng, geo.accuracy);
  }
  const late = t.lateMinutes(at, WORK_START);
  if (late > 0) notify(req.user.id, 'تسجيل حضور متأخر', `سجّلت حضور ${t.timeHM(new Date(at))}، يعني متأخر ${late} دقيقة عن ${WORK_START}.`);
  res.json({ record: recordView(getRecord(req.user.id, today)), late_minutes: late });
});

app.post('/api/check-out', perms.requirePerm('attendance.check_out'), (req, res) => {
  const geo = geoFrom(req.body);
  if (!geo) return res.status(400).json({ error: 'لازم نعرف مكانك وقت التسجيل. فعّل اللوكيشن واسمح للمتصفح.' });
  const today = t.dayKey();
  const existing = getRecord(req.user.id, today);
  if (!existing || !existing.check_in_at) return res.status(409).json({ error: 'مسجّلتش حضور النهارده، فمينفعش تسجّل انصراف.' });
  if (existing.check_out_at) return res.status(409).json({ error: 'أنت مسجّل انصراف النهارده بالفعل.' });
  db.prepare(`UPDATE attendance SET check_out_at=?, check_out_lat=?, check_out_lng=?, check_out_accuracy=? WHERE id=?`)
    .run(nowIso(), geo.lat, geo.lng, geo.accuracy, existing.id);
  res.json({ record: recordView(getRecord(req.user.id, today)) });
});

app.get('/api/history', perms.requirePerm('attendance.history_own'), (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : t.monthKey();
  const rows = db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date LIKE ? ORDER BY work_date DESC')
    .all(req.user.id, `${month}-%`);
  res.json({ month, rows: rows.map(recordView), summary: monthSummary(req.user.id, month) });
});

// ---------- requests (employee) ----------
app.get('/api/leaves', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM leave_requests WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ rows: rows.map((r) => ({ ...r, type_label: LEAVE_TYPES[r.type] || r.type })) });
});

app.post('/api/leaves', perms.requirePerm('leave.submit'), (req, res) => {
  const type = String(req.body?.type || '');
  const start = String(req.body?.start_date || '');
  const end = String(req.body?.end_date || '');
  const reason = String(req.body?.reason || '').trim();
  if (!LEAVE_TYPES[type]) return res.status(400).json({ error: 'اختار نوع الإجازة.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return res.status(400).json({ error: 'التواريخ مش مظبوطة.' });
  if (end < start) return res.status(400).json({ error: 'تاريخ النهاية لازم يكون بعد البداية.' });
  if (reason.length < 3) return res.status(400).json({ error: 'اكتب سبب الإجازة.' });
  db.prepare(`INSERT INTO leave_requests (user_id, type, start_date, end_date, reason, status, created_at)
    VALUES (?,?,?,?,?, 'pending', ?)`).run(req.user.id, type, start, end, reason, nowIso());
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
  for (const a of admins) notify(a.id, 'طلب إجازة جديد', `${req.user.name} قدّم طلب ${LEAVE_TYPES[type]} من ${start} إلى ${end}.`);
  res.status(201).json({ ok: true });
});

app.get('/api/corrections', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM correction_requests WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ rows });
});

app.post('/api/corrections', perms.requirePerm('correction.submit'), (req, res) => {
  const workDate = String(req.body?.work_date || '');
  const inTime = req.body?.check_in_time ? String(req.body.check_in_time) : null;
  const outTime = req.body?.check_out_time ? String(req.body.check_out_time) : null;
  const reason = String(req.body?.reason || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return res.status(400).json({ error: 'اختار تاريخ العمل.' });
  if (workDate > t.dayKey()) return res.status(400).json({ error: 'مينفعش تصحّح يوم لسه مجاش.' });
  const okTime = (v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  if (!okTime(inTime) || !okTime(outTime)) return res.status(400).json({ error: 'الوقت لازم يكون بصيغة HH:MM.' });
  if (!inTime && !outTime) return res.status(400).json({ error: 'اكتب وقت الحضور أو الانصراف على الأقل.' });
  if (reason.length < 3) return res.status(400).json({ error: 'اكتب سبب التصحيح.' });
  db.prepare(`INSERT INTO correction_requests (user_id, work_date, check_in_time, check_out_time, reason, status, created_at)
    VALUES (?,?,?,?,?, 'pending', ?)`).run(req.user.id, workDate, inTime, outTime, reason, nowIso());
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
  for (const a of admins) notify(a.id, 'طلب تصحيح جديد', `${req.user.name} طلب تصحيح سجل يوم ${workDate}.`);
  res.status(201).json({ ok: true });
});

// ---------- notifications ----------
app.get('/api/notifications', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60').all(req.user.id);
  res.json({
    rows: rows.map((r) => ({ ...r, is_read: !!r.read_at })),
    unread: rows.filter((r) => !r.read_at).length,
  });
});

app.post('/api/notifications/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(nowIso(), req.user.id);
  res.json({ ok: true });
});

// ---------- admin ----------
app.get('/api/admin/employees', perms.requireAnyPerm(['admin.employees.manage', 'admin.records.view_all', 'admin.permissions.manage', 'admin.requests.review']), (req, res) => {
  const rows = db.prepare(`SELECT * FROM users ORDER BY role DESC, name`).all();
  const today = t.dayKey();
  res.json({
    rows: rows.map((u) => {
      const rec = getRecord(u.id, today);
      return {
        ...publicUser(u),
        created_at: u.created_at,
        today_status: rec && rec.check_in_at ? (rec.check_out_at ? 'present' : 'open') : 'absent',
        month_summary: monthSummary(u.id, t.monthKey()),
      };
    }),
  });
});

app.post('/api/admin/employees', perms.requirePerm('admin.employees.manage'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (name.length < 3) return res.status(400).json({ error: 'اكتب اسم الموظف.' });
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) return res.status(400).json({ error: 'اسم المستخدم حروف إنجليزي وأرقام بس، ٣ حروف على الأقل.' });
  if (password.length < 8) return res.status(400).json({ error: 'كلمة المرور لازم ٨ حروف على الأقل.' });
  if (db.prepare('SELECT id FROM users WHERE lower(username) = ?').get(username)) {
    return res.status(409).json({ error: 'اسم المستخدم ده موجود بالفعل.' });
  }
  // مفيش تسجيل ذاتي في التطبيق خالص: الحسابات بتتعمل من شاشة الإدارة بس.
  const role = ['admin', 'supervisor', 'employee'].includes(req.body?.role) ? req.body.role : 'employee';
  const info = db.prepare(`INSERT INTO users (name, username, password_hash, role, employee_code, job_title, department, email, phone, active, created_at)
    VALUES (?,?,?,?,?,?,?,?,?, 1, ?)`).run(
    name, username, hashPassword(password), role,
    String(req.body?.employee_code || '').trim() || null,
    String(req.body?.job_title || '').trim() || null,
    String(req.body?.department || '').trim() || null,
    String(req.body?.email || '').trim() || null,
    String(req.body?.phone || '').trim() || null,
    nowIso(),
  );
  const newId = Number(info.lastInsertRowid);
  if (Array.isArray(req.body?.permissions)) {
    for (const key of req.body.permissions) if (perms.KEYS.includes(key)) perms.grant(newId, key, req.user.id);
  } else {
    perms.grantDefaults(newId, role);
  }
  notify(newId, 'أهلاً بيك في التطبيق', 'تم إنشاء حسابك. سجّل حضورك أول ما توصل.');
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.patch('/api/admin/employees/:id', perms.requirePerm('admin.employees.manage'), (req, res) => {
  const id = Number(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'الحساب مش موجود.' });

  if (req.body?.role && req.body.role !== user.role) {
    if (!['admin', 'supervisor', 'employee'].includes(req.body.role)) return res.status(400).json({ error: 'الدور غير معروف.' });
    if (user.id === req.user.id) return res.status(400).json({ error: 'مينفعش تغيّر لافتة دور حسابك إنت.' });
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(req.body.role, id);
    notify(id, 'تم تحديث دورك', 'الدور الجديد بيظهر في الملف الشخصي.');
  }

  if (typeof req.body?.active === 'boolean') {
    if (!req.body.active) {
      if (user.id === req.user.id) return res.status(400).json({ error: 'مينفعش توقف حسابك إنت.' });
      const last = db.prepare(`SELECT COUNT(*) AS c FROM user_permissions up JOIN users u ON u.id = up.user_id
        WHERE up.permission_key = 'admin.permissions.manage' AND u.active = 1 AND up.user_id <> ?`).get(id).c;
      if (last === 0 && perms.has(id, 'admin.permissions.manage')) {
        return res.status(400).json({ error: 'الحساب ده آخر واحد عنده صلاحية إدارة الصلاحيات.' });
      }
    }
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(req.body.active ? 1 : 0, id);
    if (!req.body.active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }

  if (req.body?.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ error: 'كلمة المرور لازم ٨ حروف على الأقل.' });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(req.body.password), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }

  for (const f of ['name', 'job_title', 'department', 'email', 'phone', 'employee_code']) {
    if (typeof req.body?.[f] === 'string') {
      db.prepare(`UPDATE users SET ${f} = ? WHERE id = ?`).run(req.body[f].trim() || null, id);
    }
  }
  res.json({ ok: true });
});

app.delete('/api/admin/employees/:id', perms.requirePerm('admin.employees.manage'), (req, res) => {
  const id = Number(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'الحساب مش موجود.' });
  if (user.id === req.user.id) return res.status(400).json({ error: 'مينفعش تحذف حسابك إنت.' });
  if (perms.has(id, 'admin.permissions.manage')) {
    const others = db.prepare(`SELECT COUNT(*) AS c FROM user_permissions up JOIN users u ON u.id = up.user_id
      WHERE up.permission_key = 'admin.permissions.manage' AND u.active = 1 AND up.user_id <> ?`).get(id).c;
    if (others === 0) return res.status(400).json({ error: 'الحساب ده آخر واحد عنده صلاحية إدارة الصلاحيات.' });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/admin/history', perms.requirePerm('admin.records.view_all'), (req, res) => {
  const userId = Number(req.query.user_id);
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : t.monthKey();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ error: 'الموظف مش موجود.' });
  const rows = db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date LIKE ? ORDER BY work_date DESC')
    .all(userId, `${month}-%`);
  res.json({
    month, employee: publicUser(user),
    rows: rows.map((r) => {
      const view = recordView(r);
      const netMin = r.check_in_at && r.check_out_at ? t.minutesBetween(r.check_in_at, r.check_out_at) : 0;
      return { ...view, overtime_minutes: Math.max(0, netMin - STANDARD_MIN) };
    }),
    summary: monthSummary(userId, month),
  });
});

app.post('/api/admin/attendance/:id/overtime', perms.requirePerm('admin.overtime.approve'), (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM attendance WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'السجل مش موجود.' });
  const approved = !!req.body?.approved;
  db.prepare('UPDATE attendance SET overtime_approved = ? WHERE id = ?').run(approved ? 1 : 0, id);
  if (approved) notify(row.user_id, 'تم اعتماد العمل الإضافي', `تم اعتماد الإضافي ليوم ${row.work_date}.`);
  res.json({ ok: true });
});

app.get('/api/admin/requests', perms.requirePerm('admin.requests.review'), (req, res) => {
  const leaves = db.prepare(`SELECT l.*, u.name AS employee_name, u.employee_code
    FROM leave_requests l JOIN users u ON u.id = l.user_id ORDER BY (l.status = 'pending') DESC, l.created_at DESC`).all();
  const corrections = db.prepare(`SELECT c.*, u.name AS employee_name, u.employee_code
    FROM correction_requests c JOIN users u ON u.id = c.user_id ORDER BY (c.status = 'pending') DESC, c.created_at DESC`).all();
  res.json({
    leaves: leaves.map((r) => ({ ...r, type_label: LEAVE_TYPES[r.type] || r.type })),
    corrections,
  });
});

app.post('/api/admin/requests/leave/:id', perms.requirePerm('admin.requests.review'), (req, res) => {
  const id = Number(req.params.id);
  const action = String(req.body?.action || '');
  const note = String(req.body?.note || '').trim() || null;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'الإجراء غير معروف.' });
  const row = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'الطلب مش موجود.' });
  if (row.status !== 'pending') return res.status(409).json({ error: 'الطلب ده اتراجع خلاص.' });
  const status = action === 'approve' ? 'approved' : 'rejected';
  db.prepare('UPDATE leave_requests SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
    .run(status, note, req.user.id, nowIso(), id);
  notify(row.user_id, status === 'approved' ? 'تمت الموافقة على طلب إجازتك' : 'طلب إجازتك اترفض',
    `${LEAVE_TYPES[row.type] || row.type} من ${row.start_date} إلى ${row.end_date}.${note ? ` ملاحظة: ${note}` : ''}`);
  res.json({ ok: true });
});

app.post('/api/admin/requests/correction/:id', perms.requirePerm('admin.requests.review'), (req, res) => {
  const id = Number(req.params.id);
  const action = String(req.body?.action || '');
  const note = String(req.body?.note || '').trim() || null;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'الإجراء غير معروف.' });
  const row = db.prepare('SELECT * FROM correction_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'الطلب مش موجود.' });
  if (row.status !== 'pending') return res.status(409).json({ error: 'الطلب ده اتراجع خلاص.' });
  const status = action === 'approve' ? 'approved' : 'rejected';

  if (action === 'approve') {
    const existing = getRecord(row.user_id, row.work_date);
    const inIso = row.check_in_time ? t.localToIso(row.work_date, row.check_in_time) : (existing?.check_in_at ?? null);
    const outIso = row.check_out_time ? t.localToIso(row.work_date, row.check_out_time) : (existing?.check_out_at ?? null);
    if (existing) {
      db.prepare('UPDATE attendance SET check_in_at = ?, check_out_at = ?, note = ? WHERE id = ?')
        .run(inIso, outIso, 'تم التصحيح بموافقة الأدمن', existing.id);
    } else {
      db.prepare(`INSERT INTO attendance (user_id, work_date, check_in_at, check_out_at, note)
        VALUES (?,?,?,?,?)`).run(row.user_id, row.work_date, inIso, outIso, 'تم التصحيح بموافقة الأدمن');
    }
  }

  db.prepare('UPDATE correction_requests SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
    .run(status, note, req.user.id, nowIso(), id);
  notify(row.user_id, status === 'approved' ? 'تم تصحيح سجلك' : 'طلب التصحيح اترفض',
    `يوم ${row.work_date}.${note ? ` ملاحظة: ${note}` : ''}`);
  res.json({ ok: true });
});

app.get('/api/admin/summary', perms.requirePerm('admin.records.view_all'), (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : t.monthKey();
  const employees = db.prepare("SELECT id, name, employee_code FROM users WHERE role = 'employee' AND active = 1").all();
  res.json({ month, rows: employees.map((e) => ({ ...e, summary: monthSummary(e.id, month) })) });
});

// ---------- permissions (admin) ----------
app.get('/api/admin/permissions', perms.requirePerm('admin.permissions.manage'), (req, res) => {
  const users = db.prepare('SELECT id, name, username, role, active FROM users ORDER BY role DESC, name').all();
  res.json({
    catalog: perms.CATALOG,
    users: users.map((u) => ({ ...u, permissions: perms.listFor(u.id) })),
  });
});

app.post('/api/admin/permissions', perms.requirePerm('admin.permissions.manage'), (req, res) => {
  const userId = Number(req.body?.user_id);
  const key = String(req.body?.key || '');
  const granted = !!req.body?.granted;
  if (!perms.KEYS.includes(key)) return res.status(400).json({ error: 'مفتاح الصلاحية غير معروف.' });
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!target) return res.status(404).json({ error: 'الحساب مش موجود.' });

  if (!granted && key === 'admin.permissions.manage') {
    if (userId === req.user.id) return res.status(400).json({ error: 'مينفعش تسحب من نفسك صلاحية إدارة الصلاحيات.' });
    const holders = db.prepare(`SELECT COUNT(*) AS c FROM user_permissions up JOIN users u ON u.id = up.user_id
      WHERE up.permission_key = ? AND u.active = 1 AND u.role = 'admin' AND up.user_id <> ?`).get(key, userId).c;
    if (holders === 0) return res.status(400).json({ error: 'لازم يفضل أدمن واحد على الأقل عنده صلاحية إدارة الصلاحيات.' });
  }

  if (granted) perms.grant(userId, key, req.user.id);
  else perms.revoke(userId, key);
  const label = (perms.CATALOG.find((p) => p.key === key) || {}).label || key;
  notify(userId, granted ? 'تم منحك صلاحية جديدة' : 'تم سحب صلاحية من حسابك', label);
  res.json({ ok: true, permissions: perms.listFor(userId) });
});

// SPA fallback
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'حصل خطأ في السيرفر. جرّب تاني.' });
});

app.listen(PORT, () => {
  console.log(`Workforce Attendance شغّال على http://localhost:${PORT}`);
});
