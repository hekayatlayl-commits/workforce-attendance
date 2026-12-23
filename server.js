'use strict';
const path = require('path');
const express = require('express');
const { db, init } = require('./src/db');
const { hashPassword, verifyPassword, newToken } = require('./src/auth');
const t = require('./src/time');
const { seed } = require('./src/seed');
const perms = require('./src/permissions');
const schedule = require('./src/schedule');
const audit = require('./src/audit');
const { localize, leaveType } = require('./src/i18n');
const { buildWorkbook } = require('./src/xlsx');

const PORT = Number(process.env.PORT || 3000);
const WORK_START = process.env.WORK_START || '09:00';
const STANDARD_MIN = Number(process.env.STANDARD_HOURS || 8) * 60;
const SESSION_DAYS = 30;
const COOKIE = 'wa_session';
// معرّف النسخة المنشورة: بيتغير مع كل نشر، والواجهة بتقارن بيه عشان تحدّث نفسها.
const BUILD_ID = process.env.RENDER_GIT_COMMIT || process.env.BUILD_ID || 'dev';
// كلمة المرور الافتراضية لأي حساب جديد — لازم تتغيّر أول دخول.
const DEFAULT_NEW_PASSWORD = '123456789';

async function bootstrap() {
  await init();
  await perms.ensureCatalog();
  await audit.ensure();
  await seed();
  await backfillPermissions();
  await schedule.load(); // مواعيد العمل: الافتراضي + التخصيص لكل حساب
  await loadTrialUsers();
  await flagDefaultPasswords();
  await ensurePrimaryAdmin();
  setInterval(() => {
    checkOfflineShifts().catch((e) => console.error('offline check:', e.message));
  }, OFFLINE_CHECK_MS);
  runAttendanceAlerts().catch((e) => console.error('alerts:', e.message));
  setInterval(() => {
    runAttendanceAlerts().catch((e) => console.error('alerts:', e.message));
  }, 5 * 60 * 1000);
}

// أي مفتاح صلاحية جديد يتضاف للكتالوج بيتوزع على الحسابات اللي معاها الصلاحية الأم
async function flagDefaultPasswords() {
  // أي حساب لسه على كلمة السر الافتراضية القديمة لازم يغيّرها أول ما يدخل
  const rows = await db.prepare('SELECT id, password_hash FROM users WHERE must_change_password = 0').all();
  for (const row of rows) {
    if (verifyPassword('Admin@1234', row.password_hash) || verifyPassword('Emp@1234', row.password_hash)) {
      await db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?').run(row.id);
    }
  }
}

// الحساب الأساسي (أول أدمن) محدش يقدر يحذفه أو يوقفه أو يغيّر باسورده من شاشة الإدارة
async function ensurePrimaryAdmin() {
  const existing = await db.prepare('SELECT id FROM users WHERE is_primary = 1 LIMIT 1').get();
  if (existing) return;
  const first = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
  if (first) await db.prepare('UPDATE users SET is_primary = 1 WHERE id = ?').run(first.id);
}

// حسابات وضع التجربة (بتتحدث عند أي منح/سحب صلاحية وعند التشغيل)
const trialUsers = new Set();
async function loadTrialUsers() {
  const rows = await db.prepare("SELECT user_id FROM user_permissions WHERE permission_key = 'attendance.anywhere'").all();
  trialUsers.clear();
  for (const r of rows) trialUsers.add(Number(r.user_id));
}
const isTrial = (userId) => trialUsers.has(Number(userId));

async function backfillPermissions() {
  const pairs = [
    ['attendance.location_track', 'attendance.check_in'],
    ['admin.location.manage', 'admin.records.view_all'],
    ['admin.reports.view', 'admin.records.view_all'],
    ['admin.audit.view', 'admin.permissions.manage'],
    ['admin.settings.manage', 'admin.records.view_all'],
    ['admin.branches.manage', 'admin.location.manage'],
    ['admin.day.review', 'admin.records.view_all'],
    ['admin.devices.manage', 'admin.employees.manage'],
    ['admin.chat.manage', 'admin.employees.manage'],
  ];
  for (const [newKey, parentKey] of pairs) {
    await db.prepare(`INSERT INTO user_permissions (user_id, permission_key, granted_by, granted_at)
      SELECT user_id, ?, NULL, ? FROM user_permissions WHERE permission_key = ?
      ON CONFLICT (user_id, permission_key) DO NOTHING`).run(newKey, new Date().toISOString(), parentKey);
  }
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

// بعد التحويل لـ Postgres كل الهاندلرز بقت async، والغلاف ده بيمسك أي خطأ ويبعته لميدلوير الأخطاء
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
for (const method of ['get', 'post', 'patch', 'put', 'delete']) {
  const original = app[method].bind(app);
  app[method] = (routePath, ...handlers) => original(routePath, ...handlers.map((h) => wrap(h)));
}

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

async function publicUser(u) {
  return {
    id: u.id, name: u.name, username: u.username, role: u.role,
    employee_code: u.employee_code, job_title: u.job_title,
    department: u.department, email: u.email, phone: u.phone, active: !!u.active,
    lang: u.lang || 'ar',
    theme: u.theme || 'auto',
    must_change_password: !!u.must_change_password,
    is_primary: !!u.is_primary,
    prefs: {
      notify_requests: u.notify_requests === undefined ? true : !!u.notify_requests,
      notify_geofence: u.notify_geofence === undefined ? true : !!u.notify_geofence,
      notify_offline: u.notify_offline === undefined ? true : !!u.notify_offline,
    },
    permissions: await perms.listFor(u.id),
  };
}

app.use(async (req, res, next) => {
  try {
  const token = parseCookies(req)[COOKIE];
  req.user = null;
  if (token) {
    const row = await db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > ?`).get(token, nowIso());
    if (row && row.active) req.user = row;
  }
  req.lang = req.user ? (req.user.lang || 'ar') : (String(req.headers['x-lang'] || (req.body && req.body.lang) || 'ar').toLowerCase() === 'en' ? 'en' : 'ar');
  next();
  } catch (e) { next(e); }
});

app.use((req, res, next) => {
  const original = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === 'object' && typeof body.error === 'string') {
      body = { ...body, error: localize(req.lang, body.error) };
    }
    return original(body);
  };
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'الجلسة منتهية، سجّل الدخول تاني.' });
  next();
}

async function notify(userId, title, body, titleEn, bodyEn, category) {
  if (category) {
    const u = await db.prepare('SELECT notify_requests, notify_geofence, notify_offline FROM users WHERE id = ?').get(userId);
    const prefs = { requests: u && u.notify_requests, geofence: u && u.notify_geofence, offline: u && u.notify_offline };
    if (prefs[category] === 0) return;
  }
  await db.prepare('INSERT INTO notifications (user_id, title, body, title_en, body_en, created_at) VALUES (?,?,?,?,?,?)')
    .run(userId, title, body || null, titleEn || null, bodyEn || null, nowIso());
}

const LEAVE_TYPES = {
  annual: 'إجازة سنوية',
  sick: 'إجازة مرضية',
  unpaid: 'إجازة بدون راتب',
  emergency: 'إجازة طارئة',
};

async function getRecord(userId, workDate) {
  return await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date = ?').get(userId, workDate);
}

function recordView(r) {
  if (!r) return null;
  const netMin = r.check_in_at && r.check_out_at ? t.minutesBetween(r.check_in_at, r.check_out_at) : null;
  return {
    id: r.id,
    work_date: r.work_date,
    check_in: r.check_in_at ? t.time12(new Date(r.check_in_at)) : null,
    check_out: r.check_out_at ? t.time12(new Date(r.check_out_at)) : null,
    net_hours: netMin === null ? null : round1(netMin / 60),
    late_minutes: r.check_in_at && !isTrial(r.user_id) ? schedule.lateMinutes(r.user_id, r.check_in_at) : 0,
    early_leave_minutes: r.check_out_at ? schedule.earlyLeaveMinutes(r.user_id, r.check_out_at) : 0,
    work_start: schedule.get(r.user_id).start,
    work_end: schedule.get(r.user_id).end,
    overtime_approved: !!r.overtime_approved,
    status: !r.check_in_at ? 'absent' : (r.check_out_at ? 'present' : 'open'),
  };
}

async function approvedLeaveDays(userId, month) {
  const rows = await db.prepare(`SELECT start_date, end_date FROM leave_requests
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

async function monthSummary(userId, month) {
  const rows = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date LIKE ?').all(userId, `${month}-%`);
  const user = await db.prepare('SELECT created_at FROM users WHERE id = ?').get(userId);
  const joined = user ? t.dayKey(new Date(user.created_at)) : `${month}-01`;
  const today = t.dayKey();
  const presentDates = new Set(rows.filter((r) => r.check_in_at).map((r) => r.work_date));
  const leaveSet = await approvedLeaveDays(userId, month);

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
    if (!isTrial(userId) && schedule.lateMinutes(userId, r.check_in_at) > 0) lateDays += 1;
  }

  let absent = 0;
  for (const day of t.monthDays(month)) {
    if (day >= today) break; // النهارده لسه مخلصش، مش بيتحسب غياب
    if (day < joined) continue;
    if (!schedule.isWorkDay(userId, day)) continue;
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

app.post('/api/login', async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!username || !password) return res.status(400).json({ error: 'اكتب اسم المستخدم وكلمة المرور.' });
  const key = `${req.ip}|${username}`;
  if (tooManyAttempts(key)) return res.status(429).json({ error: 'محاولات كتير غلط. استنى ١٠ دقايق وجرّب تاني.' });

  const user = await db.prepare('SELECT * FROM users WHERE lower(username) = ?').get(username);
  if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
    noteFailedAttempt(key);
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غلط.' });
  }
  loginAttempts.delete(key);
  if (user.must_change_password) {
    const today = t.dayKey();
    const seen = await db.prepare(`SELECT 1 AS ok FROM audit_log
      WHERE action = 'password.temp_password_in_use' AND target_id = ? AND created_at >= ? LIMIT 1`)
      .get(user.id, `${today}T00:00:00.000Z`);
    if (!seen) {
      await audit.record(req, {
        action: 'password.temp_password_in_use', targetType: 'user', targetId: user.id, targetName: user.name,
        summaryAr: `«${user.name}» دخل وهو لسه على كلمة المرور المؤقتة`,
        summaryEn: `"${user.name}" signed in while still on the temporary password`,
      });
    }
  }
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)')
    .run(token, user.id, nowIso(), expires);
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure,
    maxAge: SESSION_DAYS * 864e5, path: '/',
  });
  res.json({ user: await publicUser(user) });
});

app.post('/api/logout', async (req, res) => {
  const token = parseCookies(req)[COOKIE];
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/version', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ build: BUILD_ID });
});

// فحص الجلسة: بيرجع 200 دايماً (حتى لو مفيش جلسة) عشان المتصفح ما يسجّلش خطأ 401 في الكونسول
app.get('/api/session', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ user: req.user ? await publicUser(req.user) : null });
});

app.get('/api/me', requireAuth, async (req, res) => {
  res.json({ user: await publicUser(req.user), server_time: nowIso() });
});

app.post('/api/change-password', requireAuth, async (req, res) => {
  const current = String(req.body?.current_password || '');
  const next = String(req.body?.new_password || '');
  if (!verifyPassword(current, req.user.password_hash)) return res.status(400).json({ error: 'كلمة المرور الحالية غلط.' });
  if (next.length < 8) return res.status(400).json({ error: 'كلمة المرور الجديدة لازم ٨ حروف على الأقل.' });
  await db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(next), req.user.id);
  await db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(req.user.id, parseCookies(req)[COOKIE] || '');
  await audit.record(req, {
    action: 'password.change_self', targetType: 'user', targetId: req.user.id, targetName: req.user.name,
    summaryAr: 'غيّر كلمة المرور بتاعته وسجّل خروج من باقي الأجهزة',
    summaryEn: 'Changed their own password and signed out other devices',
  });
  res.json({ ok: true, must_change_password: false });
});

// ---------- attendance (employee) ----------
app.get('/api/today', requireAuth, async (req, res) => {
  const today = t.dayKey();
  const record = await getRecord(req.user.id, today);
  const leave = await db.prepare(`SELECT * FROM leave_requests WHERE user_id = ? AND status = 'approved'
    AND start_date <= ? AND end_date >= ?`).get(req.user.id, today, today);
  res.json({
    today,
    server_time: nowIso(),
    trial_mode: await perms.has(req.user.id, 'attendance.anywhere'),
    work_start: schedule.get(req.user.id).start,
    work_end: schedule.get(req.user.id).end,
    work_days: schedule.get(req.user.id).days,
    standard_hours: STANDARD_MIN / 60,
    record: recordView(record),
    on_leave: leave ? leaveType(req.lang, leave.type) : null,
    can_check_in: (!record || !record.check_in_at) && await perms.has(req.user.id, 'attendance.check_in'),
    can_check_out: !!(record && record.check_in_at && !record.check_out_at) && await perms.has(req.user.id, 'attendance.check_out'),
  });
});

function geoFrom(body) {
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  const accuracy = body?.accuracy == null ? null : Number(body.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, accuracy: Number.isFinite(accuracy) ? accuracy : null };
}

/** إشعار فوري لكل من عنده صلاحية عرض سجلات الجميع بأي تسجيل حضور أو انصراف */
// سجل التدقيق بيتكتب قبل ما نرد على المستخدم، أما تنبيهات المديرين فبتمشي في الخلفية
// بعد الرد عشان زرار التسجيل ما يستناش حد.
async function auditPunch(user, kind, at, geo) {
  const hm = t.time12(new Date(at));
  const place = geo ? `${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)}` : '—';
  const mapLink = geo ? `https://www.google.com/maps?q=${geo.lat},${geo.lng}` : null;
  await audit.record({ user }, {
    action: kind === 'in' ? 'attendance.check_in' : 'attendance.check_out',
    targetType: 'user', targetId: user.id, targetName: user.name,
    summaryAr: `${kind === 'in' ? 'سجّل حضور' : 'سجّل انصراف'} الساعة ${hm} — الموقع: ${place}`,
    summaryEn: `Checked ${kind === 'in' ? 'in' : 'out'} at ${hm} — location: ${place}`,
    details: { lat: geo ? geo.lat : null, lng: geo ? geo.lng : null, accuracy: geo ? geo.accuracy : null, map: mapLink },
  });
}

async function notifyPunch(user, kind, at, geo) {
  const managers = await managerIds();
  const hm = t.time12(new Date(at));
  const place = geo ? `${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)}` : '—';
  await Promise.all(managers.filter((m) => m !== user.id).map((m) => notify(m,
    kind === 'in' ? 'تسجيل حضور' : 'تسجيل انصراف',
    `${user.name} سجّل ${kind === 'in' ? 'حضور' : 'انصراف'} الساعة ${hm} — الموقع: ${place}`,
    kind === 'in' ? 'Check-in' : 'Check-out',
    `${user.name} checked ${kind === 'in' ? 'in' : 'out'} at ${hm} — location: ${place}`)));
}

// ---------- ربط الجهاز ----------
function deviceLabel(ua, platform) {
  const s = `${ua || ''} ${platform || ''}`;
  if (/iPhone/i.test(s)) return 'iPhone';
  if (/iPad/i.test(s)) return 'iPad';
  if (/Samsung|SM-[A-Z0-9]+/i.test(s)) {
    const m = /SM-[A-Z0-9]+/i.exec(s);
    return `Samsung ${m ? m[0].toUpperCase() : ''}`.trim();
  }
  if (/Pixel/i.test(s)) return 'Google Pixel';
  if (/HUAWEI|Huawei/i.test(s)) return 'Huawei';
  if (/OPPO|CPH[0-9]+/i.test(s)) return 'OPPO';
  if (/Xiaomi|Redmi|MI [0-9]/i.test(s)) return 'Xiaomi';
  if (/Android/i.test(s)) return 'Android';
  if (/Windows/i.test(s)) return 'Windows PC';
  if (/Macintosh|Mac OS X/i.test(s)) return 'Mac';
  if (/Linux/i.test(s)) return 'Linux';
  return 'جهاز غير معروف';
}

async function notifyManagers(titleAr, bodyAr, titleEn, bodyEn) {
  const managers = await managerIds();
  await Promise.all(managers.map((m) => notify(m, titleAr, bodyAr, titleEn, bodyEn)));
}

/**
 * بيتأكد إن الجهاز اللي بيسجّل هو الجهاز المربوط بالحساب.
 * أول جهاز يسجّل لحساب بيتربط تلقائيًا، وأي جهاز تاني بيترفض
 * وبيتبعت طلب موافقة للأدمن.
 */
async function checkDevice(req, user) {
  const deviceId = String(req.body?.device_id || '').trim().slice(0, 80);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  if (!deviceId) {
    return { ok: false, status: 400, error: 'محتاجين نتعرّف على الجهاز. افتح التطبيق تاني وجرّب.' };
  }
  const now = nowIso();
  const label = deviceLabel(ua, req.body?.platform);
  let dev = await db.prepare('SELECT * FROM devices WHERE user_id = ? AND device_id = ?').get(user.id, deviceId);
  const bound = await db.prepare('SELECT * FROM devices WHERE user_id = ? AND bound = 1').get(user.id);

  if (!dev) {
    const first = !bound;
    const info = await db.prepare(`INSERT INTO devices (user_id, device_id, label, user_agent, bound, status, first_seen_at, last_seen_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(user.id, deviceId, label, ua, first ? 1 : 0, first ? 'approved' : 'pending', now, now);
    dev = await db.prepare('SELECT * FROM devices WHERE id = ?').get(Number(info.lastInsertRowid));
    if (first) {
      await audit.record({ user }, {
        action: 'device.bound', targetType: 'user', targetId: user.id, targetName: user.name,
        summaryAr: `أول جهاز اتربط بحسابه: ${label}`,
        summaryEn: `First device bound to the account: ${label}`,
      });
      return { ok: true, device: dev };
    }
    await notifyManagers('طلب جهاز جديد', `${user.name} حاول يسجّل من جهاز جديد (${label}). محتاج موافقتك.`,
      'New device request', `${user.name} tried to register from a new device (${label}). Needs your approval.`);
    await audit.record({ user }, {
      action: 'device.request', targetType: 'user', targetId: user.id, targetName: user.name,
      summaryAr: `حاول يسجّل من جهاز جديد (${label}) — مستني موافقة الأدمن`,
      summaryEn: `Tried to register from a new device (${label}) — waiting for admin approval`,
    });
    return { ok: false, status: 403, code: 'device_pending', error: 'الجهاز ده مش مربوط بحسابك. بعتنا طلب للأدمن، استنى الموافقة.' };
  }

  await db.prepare('UPDATE devices SET last_seen_at = ?, label = COALESCE(?, label), user_agent = ? WHERE id = ?').run(now, label, ua, dev.id);
  if (dev.bound !== 1) {
    if (dev.status === 'rejected') {
      return { ok: false, status: 403, code: 'device_rejected', error: 'الجهاز ده مرفوض من الأدمن. كلّمه يفعّله أو استخدم جهازك المربوط.' };
    }
    return { ok: false, status: 403, code: 'device_pending', error: 'الجهاز ده لسه مستني موافقة الأدمن.' };
  }
  return { ok: true, device: dev };
}

app.post('/api/check-in', perms.requirePerm('attendance.check_in'), async (req, res) => {
  const dev = await checkDevice(req, req.user);
  if (!dev.ok) return res.status(dev.status).json({ error: dev.error, code: dev.code });
  const geo = geoFrom(req.body);
  if (!geo) return res.status(400).json({ error: 'لازم نعرف مكانك وقت التسجيل. فعّل اللوكيشن واسمح للمتصفح.' });
  // وضع التجربة: الحساب ده بيتخطى فحص النطاق (مؤقت، وبيتسجل في التدقيق)
  const anywhere = await perms.has(req.user.id, 'attendance.anywhere');
  const zone = anywhere ? { configured: false, inside: true, distance: 0, nearest: null } : await zoneCheck(geo.lat, geo.lng);
  if (zone.configured && !zone.inside) {
    return res.status(403).json({
      code: 'outside_zone',
      error: `أنت بره أماكن العمل المسموحة. أقرب مكان «${zone.nearest ? zone.nearest.name : '—'}» بعيد عنك ${zone.distance} متر (المسموح ${zone.nearest ? zone.nearest.radius_m : 0} متر).`,
    });
  }
  const today = t.dayKey();
  const existing = await getRecord(req.user.id, today);
  if (existing && existing.check_in_at) return res.status(409).json({ error: 'أنت مسجّل حضور النهارده بالفعل.' });
  const at = nowIso();
  if (existing) {
    await db.prepare(`UPDATE attendance SET check_in_at=?, check_in_lat=?, check_in_lng=?, check_in_accuracy=? WHERE id=?`)
      .run(at, geo.lat, geo.lng, geo.accuracy, existing.id);
  } else {
    await db.prepare(`INSERT INTO attendance (user_id, work_date, check_in_at, check_in_lat, check_in_lng, check_in_accuracy)
      VALUES (?,?,?,?,?,?)`).run(req.user.id, today, at, geo.lat, geo.lng, geo.accuracy);
  }
  await auditPunch(req.user, 'in', at, geo);
  const late = isTrial(req.user.id) ? 0 : schedule.lateMinutes(req.user.id, at);
  const saved = recordView(await getRecord(req.user.id, today));
  res.json({ record: saved, late_minutes: late });
  notifyPunch(req.user, 'in', at, geo).catch(() => {});
  if (late > 0) notify(req.user.id,
    'تسجيل حضور متأخر', `سجّلت حضور ${t.time12(new Date(at))}، يعني متأخر ${late} دقيقة عن ${t.time12(schedule.get(req.user.id).start)}.`,
    'Late check-in', `You checked in at ${t.time12(new Date(at))}, which is ${late} minutes after ${t.time12(schedule.get(req.user.id).start)}.`).catch(() => {});
});

app.post('/api/check-out', perms.requirePerm('attendance.check_out'), async (req, res) => {
  const dev = await checkDevice(req, req.user);
  if (!dev.ok) return res.status(dev.status).json({ error: dev.error, code: dev.code });
  const geo = geoFrom(req.body);
  if (!geo) return res.status(400).json({ error: 'لازم نعرف مكانك وقت التسجيل. فعّل اللوكيشن واسمح للمتصفح.' });
  const today = t.dayKey();
  const existing = await getRecord(req.user.id, today);
  if (!existing || !existing.check_in_at) return res.status(409).json({ error: 'مسجّلتش حضور النهارده، فمينفعش تسجّل انصراف.' });
  if (existing.check_out_at) return res.status(409).json({ error: 'أنت مسجّل انصراف النهارده بالفعل.' });
  const at = nowIso();
  await db.prepare(`UPDATE attendance SET check_out_at=?, check_out_lat=?, check_out_lng=?, check_out_accuracy=? WHERE id=?`)
    .run(at, geo.lat, geo.lng, geo.accuracy, existing.id);
  await auditPunch(req.user, 'out', at, geo);
  const savedOut = recordView(await getRecord(req.user.id, today));
  res.json({ record: savedOut });
  notifyPunch(req.user, 'out', at, geo).catch(() => {});
});

app.get('/api/history', perms.requirePerm('attendance.history_own'), async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : t.monthKey();
  const rows = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date LIKE ? ORDER BY work_date DESC')
    .all(req.user.id, `${month}-%`);
  res.json({ month, rows: rows.map(recordView), summary: await monthSummary(req.user.id, month) });
});

// ---------- requests (employee) ----------
app.get('/api/leaves', requireAuth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM leave_requests WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ rows: rows.map((r) => ({ ...r, type_label: leaveType(req.lang, r.type) })) });
});

app.post('/api/leaves', perms.requirePerm('leave.submit'), async (req, res) => {
  const type = String(req.body?.type || '');
  const start = String(req.body?.start_date || '');
  const end = String(req.body?.end_date || '');
  const reason = String(req.body?.reason || '').trim();
  if (!LEAVE_TYPES[type]) return res.status(400).json({ error: 'اختار نوع الإجازة.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return res.status(400).json({ error: 'التواريخ مش مظبوطة.' });
  if (end < start) return res.status(400).json({ error: 'تاريخ النهاية لازم يكون بعد البداية.' });
  if (reason.length < 3) return res.status(400).json({ error: 'اكتب سبب الإجازة.' });
  await db.prepare(`INSERT INTO leave_requests (user_id, type, start_date, end_date, reason, status, created_at)
    VALUES (?,?,?,?,?, 'pending', ?)`).run(req.user.id, type, start, end, reason, nowIso());
  const admins = await db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
  for (const a of admins) {
    await notify(a.id,
      'طلب إجازة جديد', `${req.user.name} قدّم طلب ${leaveType('ar', type)} من ${start} إلى ${end}.`,
      'New leave request', `${req.user.name} submitted a leave request (${leaveType('en', type)}) from ${start} to ${end}.`, 'requests');
  }
  res.status(201).json({ ok: true });
});

app.get('/api/corrections', requireAuth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM correction_requests WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ rows });
});

app.post('/api/corrections', perms.requirePerm('correction.submit'), async (req, res) => {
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
  await db.prepare(`INSERT INTO correction_requests (user_id, work_date, check_in_time, check_out_time, reason, status, created_at)
    VALUES (?,?,?,?,?, 'pending', ?)`).run(req.user.id, workDate, inTime, outTime, reason, nowIso());
  const admins = await db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
  for (const a of admins) {
    await notify(a.id,
      'طلب تصحيح جديد', `${req.user.name} طلب تصحيح سجل يوم ${workDate}.`,
      'New correction request', `${req.user.name} requested a correction for ${workDate}.`, 'requests');
  }
  res.status(201).json({ ok: true });
});

// ---------- notifications ----------
app.get('/api/notifications', requireAuth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60').all(req.user.id);
  const en = req.lang === 'en';
  res.json({
    rows: rows.map((r) => ({
      id: r.id,
      title: en ? (r.title_en || r.title) : r.title,
      body: en ? (r.body_en || r.body) : r.body,
      read_at: r.read_at,
      created_at: r.created_at,
      is_read: !!r.read_at,
    })),
    unread: rows.filter((r) => !r.read_at).length,
  });
});

app.post('/api/logout-all', requireAuth, async (req, res) => {
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

app.post('/api/notifications/read', requireAuth, async (req, res) => {
  await db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(nowIso(), req.user.id);
  res.json({ ok: true });
});

// ---------- admin ----------
app.get('/api/admin/employees', perms.requireAnyPerm(['admin.employees.manage', 'admin.records.view_all', 'admin.permissions.manage', 'admin.requests.review']), async (req, res) => {
  const rows = await db.prepare(`SELECT * FROM users ORDER BY role DESC, name`).all();
  const today = t.dayKey();
  res.json({
    rows: await Promise.all(rows.map(async (u) => {
      const rec = await getRecord(u.id, today);
      return {
        ...(await publicUser(u)),
        created_at: u.created_at,
        today_status: rec && rec.check_in_at ? (rec.check_out_at ? 'present' : 'open') : 'absent',
        is_test: !!u.is_test,
        trial_mode: await perms.has(u.id, 'attendance.anywhere'),
        schedule: schedule.get(u.id),
        month_summary: await monthSummary(u.id, t.monthKey()),
      };
    })),
  });
});

app.post('/api/admin/employees', perms.requirePerm('admin.employees.manage'), async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '').trim() || DEFAULT_NEW_PASSWORD;
  if (name.length < 3) return res.status(400).json({ error: 'اكتب اسم الموظف.' });
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) return res.status(400).json({ error: 'اسم المستخدم حروف إنجليزي وأرقام بس، ٣ حروف على الأقل.' });
  if (password.length < 8) return res.status(400).json({ error: 'كلمة المرور لازم ٨ حروف على الأقل.' });
  if (await db.prepare('SELECT id FROM users WHERE lower(username) = ?').get(username)) {
    return res.status(409).json({ error: 'اسم المستخدم ده موجود بالفعل.' });
  }
  // مفيش تسجيل ذاتي في التطبيق خالص: الحسابات بتتعمل من شاشة الإدارة بس.
  const role = ['admin', 'supervisor', 'employee'].includes(req.body?.role) ? req.body.role : 'employee';
  const info = await db.prepare(`INSERT INTO users (name, username, password_hash, role, employee_code, job_title, department, email, phone, active, must_change_password, created_at)
    VALUES (?,?,?,?,?,?,?,?,?, 1, 1, ?)`).run(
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
    for (const key of req.body.permissions) if (perms.KEYS.includes(key)) await perms.grant(newId, key, req.user.id);
  } else {
    await perms.grantDefaults(newId, role);
  }
  await notify(newId, 'أهلاً بيك في التطبيق', 'تم إنشاء حسابك. سجّل حضورك أول ما توصل.',
    'Welcome', 'Your account was created. Check in as soon as you arrive.');
  await audit.record(req, {
    action: 'user.create', targetType: 'user', targetId: newId, targetName: name,
    summaryAr: `أنشأ حساب «${name}» (${username}) بدور ${audit.roleAr(role)}`,
    summaryEn: `Created account "${name}" (${username}) with role ${audit.roleEn(role)}`,
    details: { username, role, permissions: await perms.listFor(newId) },
  });
  res.status(201).json({ id: newId });
});

app.patch('/api/admin/employees/:id', perms.requirePerm('admin.employees.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'الحساب مش موجود.' });

  if (user.is_primary && ((req.body?.role && req.body.role !== user.role) || req.body?.active === false || req.body?.password)) {
    return res.status(400).json({ error: 'الحساب الأساسي مينفعش يتغيّر دوره أو يتوقف أو تتغيّر كلمة مروره من هنا.' });
  }

  if (req.body?.role && req.body.role !== user.role) {
    if (!['admin', 'supervisor', 'employee'].includes(req.body.role)) return res.status(400).json({ error: 'الدور غير معروف.' });
    if (user.id === req.user.id) return res.status(400).json({ error: 'مينفعش تغيّر لافتة دور حسابك إنت.' });
    await db.prepare('UPDATE users SET role = ? WHERE id = ?').run(req.body.role, id);
    await notify(id, 'تم تحديث دورك', 'الدور الجديد بيظهر في الملف الشخصي.', 'Your role label was updated', 'The new label appears on your profile.');
    await audit.record(req, {
      action: 'user.role_change', targetType: 'user', targetId: id, targetName: user.name,
      summaryAr: `غيّر دور «${user.name}» من ${audit.roleAr(user.role)} إلى ${audit.roleAr(req.body.role)}`,
      summaryEn: `Changed the role of "${user.name}" from ${audit.roleEn(user.role)} to ${audit.roleEn(req.body.role)}`,
      details: { from: user.role, to: req.body.role },
    });
  }

  if (typeof req.body?.active === 'boolean') {
    if (!req.body.active) {
      if (user.id === req.user.id) return res.status(400).json({ error: 'مينفعش توقف حسابك إنت.' });
      const last = await db.prepare(`SELECT COUNT(*) AS c FROM user_permissions up JOIN users u ON u.id = up.user_id
        WHERE up.permission_key = 'admin.permissions.manage' AND u.active = 1 AND up.user_id <> ?`).get(id).c;
      if (last === 0 && await perms.has(id, 'admin.permissions.manage')) {
        return res.status(400).json({ error: 'الحساب ده آخر واحد عنده صلاحية إدارة الصلاحيات.' });
      }
    }
    await db.prepare('UPDATE users SET active = ? WHERE id = ?').run(req.body.active ? 1 : 0, id);
    if (!req.body.active) await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    await audit.record(req, {
      action: req.body.active ? 'user.enable' : 'user.disable', targetType: 'user', targetId: id, targetName: user.name,
      summaryAr: `${req.body.active ? 'فعّل' : 'أوقف'} حساب «${user.name}»${req.body.active ? '' : ' وسجّل خروجه من كل الأجهزة'}`,
      summaryEn: `${req.body.active ? 'Enabled' : 'Disabled'} the account of "${user.name}"${req.body.active ? '' : ' and signed them out everywhere'}`,
    });
  }

  if (req.body?.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ error: 'كلمة المرور لازم ٨ حروف على الأقل.' });
    await db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hashPassword(req.body.password), id);
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    await audit.record(req, {
      action: 'user.password_reset', targetType: 'user', targetId: id, targetName: user.name,
      summaryAr: `عيّن كلمة مرور جديدة لحساب «${user.name}» ولازم يغيّرها أول دخول`,
      summaryEn: `Set a new password for "${user.name}"; they must change it on next sign-in`,
    });
  }

  const changed = [];
  for (const f of ['name', 'job_title', 'department', 'email', 'phone', 'employee_code']) {
    if (typeof req.body?.[f] === 'string') {
      await db.prepare(`UPDATE users SET ${f} = ? WHERE id = ?`).run(req.body[f].trim() || null, id);
      changed.push(f);
    }
  }
  if (changed.length) {
    const FIELDS_AR = { name: 'الاسم', job_title: 'المسمى الوظيفي', department: 'القسم', email: 'الإيميل', phone: 'الموبايل', employee_code: 'كود الموظف' };
    const FIELDS_EN = { name: 'name', job_title: 'job title', department: 'department', email: 'email', phone: 'phone', employee_code: 'employee code' };
    await audit.record(req, {
      action: 'user.update', targetType: 'user', targetId: id, targetName: user.name,
      summaryAr: `عدّل بيانات حساب «${user.name}»: ${changed.map((f) => FIELDS_AR[f]).join('، ')}`,
      summaryEn: `Edited the profile of "${user.name}": ${changed.map((f) => FIELDS_EN[f]).join(', ')}`,
      details: { fields: changed },
    });
  }
  res.json({ ok: true });
});

app.delete('/api/admin/employees/:id', perms.requirePerm('admin.employees.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'الحساب مش موجود.' });
  if (user.id === req.user.id) return res.status(400).json({ error: 'مينفعش تحذف حسابك إنت.' });
  if (user.is_primary) return res.status(400).json({ error: 'الحساب الأساسي مينفعش يتحذف.' });
  if (await perms.has(id, 'admin.permissions.manage')) {
    const others = await db.prepare(`SELECT COUNT(*) AS c FROM user_permissions up JOIN users u ON u.id = up.user_id
      WHERE up.permission_key = 'admin.permissions.manage' AND u.active = 1 AND up.user_id <> ?`).get(id).c;
    if (others === 0) return res.status(400).json({ error: 'الحساب ده آخر واحد عنده صلاحية إدارة الصلاحيات.' });
  }
  await audit.record(req, {
    action: 'user.delete', targetType: 'user', targetId: id, targetName: user.name,
    summaryAr: `حذف حساب «${user.name}» (${user.username}) نهائيًا — السجل ده بيفضل محفوظ`,
    summaryEn: `Deleted the account "${user.name}" (${user.username}) permanently — this entry is kept`,
    details: { username: user.username, role: user.role, employee_code: user.employee_code },
  });
  await db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/admin/history', perms.requirePerm('admin.records.view_all'), async (req, res) => {
  const userId = Number(req.query.user_id);
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : t.monthKey();
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ error: 'الموظف مش موجود.' });
  const rows = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date LIKE ? ORDER BY work_date DESC')
    .all(userId, `${month}-%`);
  res.json({
    month, employee: await publicUser(user),
    rows: rows.map((r) => {
      const view = recordView(r);
      const netMin = r.check_in_at && r.check_out_at ? t.minutesBetween(r.check_in_at, r.check_out_at) : 0;
      return { ...view, overtime_minutes: Math.max(0, netMin - STANDARD_MIN) };
    }),
    summary: await monthSummary(userId, month),
  });
});

app.post('/api/admin/attendance/:id/overtime', perms.requirePerm('admin.overtime.approve'), async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM attendance WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'السجل مش موجود.' });
  const approved = !!req.body?.approved;
  await db.prepare('UPDATE attendance SET overtime_approved = ? WHERE id = ?').run(approved ? 1 : 0, id);
  if (approved) await notify(row.user_id, 'تم اعتماد العمل الإضافي', `تم اعتماد الإضافي ليوم ${row.work_date}.`, 'Overtime approved', `Overtime for ${row.work_date} was approved.`);
  res.json({ ok: true });
});

app.get('/api/admin/requests', perms.requirePerm('admin.requests.review'), async (req, res) => {
  const leaves = await db.prepare(`SELECT l.*, u.name AS employee_name, u.employee_code
    FROM leave_requests l JOIN users u ON u.id = l.user_id ORDER BY (l.status = 'pending') DESC, l.created_at DESC`).all();
  const corrections = await db.prepare(`SELECT c.*, u.name AS employee_name, u.employee_code
    FROM correction_requests c JOIN users u ON u.id = c.user_id ORDER BY (c.status = 'pending') DESC, c.created_at DESC`).all();
  res.json({
    leaves: leaves.map((r) => ({ ...r, type_label: leaveType(req.lang, r.type) })),
    corrections,
  });
});

app.post('/api/admin/requests/leave/:id', perms.requirePerm('admin.requests.review'), async (req, res) => {
  const id = Number(req.params.id);
  const action = String(req.body?.action || '');
  const note = String(req.body?.note || '').trim() || null;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'الإجراء غير معروف.' });
  const row = await db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'الطلب مش موجود.' });
  if (row.status !== 'pending') return res.status(409).json({ error: 'الطلب ده اتراجع خلاص.' });
  const status = action === 'approve' ? 'approved' : 'rejected';
  await db.prepare('UPDATE leave_requests SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
    .run(status, note, req.user.id, nowIso(), id);
  await notify(row.user_id,
    status === 'approved' ? 'تمت الموافقة على طلب إجازتك' : 'طلب إجازتك اترفض',
    `${leaveType('ar', row.type)} من ${row.start_date} إلى ${row.end_date}.${note ? ` ملاحظة: ${note}` : ''}`,
    status === 'approved' ? 'Your leave request was approved' : 'Your leave request was rejected',
    `${leaveType('en', row.type)} from ${row.start_date} to ${row.end_date}.${note ? ` Note: ${note}` : ''}`);
  res.json({ ok: true });
});

app.post('/api/admin/requests/correction/:id', perms.requirePerm('admin.requests.review'), async (req, res) => {
  const id = Number(req.params.id);
  const action = String(req.body?.action || '');
  const note = String(req.body?.note || '').trim() || null;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'الإجراء غير معروف.' });
  const row = await db.prepare('SELECT * FROM correction_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'الطلب مش موجود.' });
  if (row.status !== 'pending') return res.status(409).json({ error: 'الطلب ده اتراجع خلاص.' });
  const status = action === 'approve' ? 'approved' : 'rejected';

  if (action === 'approve') {
    const existing = await getRecord(row.user_id, row.work_date);
    const inIso = row.check_in_time ? t.localToIso(row.work_date, row.check_in_time) : (existing?.check_in_at ?? null);
    const outIso = row.check_out_time ? t.localToIso(row.work_date, row.check_out_time) : (existing?.check_out_at ?? null);
    if (existing) {
      await db.prepare('UPDATE attendance SET check_in_at = ?, check_out_at = ?, note = ? WHERE id = ?')
        .run(inIso, outIso, 'تم التصحيح بموافقة الأدمن', existing.id);
    } else {
      await db.prepare(`INSERT INTO attendance (user_id, work_date, check_in_at, check_out_at, note)
        VALUES (?,?,?,?,?)`).run(row.user_id, row.work_date, inIso, outIso, 'تم التصحيح بموافقة الأدمن');
    }
  }

  await db.prepare('UPDATE correction_requests SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
    .run(status, note, req.user.id, nowIso(), id);
  await notify(row.user_id,
    status === 'approved' ? 'تم تصحيح سجلك' : 'طلب التصحيح اترفض',
    `يوم ${row.work_date}.${note ? ` ملاحظة: ${note}` : ''}`,
    status === 'approved' ? 'Your record was corrected' : 'Your correction request was rejected',
    `${row.work_date}.${note ? ` Note: ${note}` : ''}`);
  res.json({ ok: true });
});

app.get('/api/admin/summary', perms.requirePerm('admin.records.view_all'), async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : t.monthKey();
  const employees = await db.prepare("SELECT id, name, employee_code FROM users WHERE role = 'employee' AND active = 1 AND is_test = 0").all();
  const withSummaries = await Promise.all(employees.map(async (e) => ({ ...e, summary: await monthSummary(e.id, month) })));
  res.json({ month, rows: withSummaries });
});

// ---------- permissions (admin) ----------
app.get('/api/admin/permissions', perms.requirePerm('admin.permissions.manage'), async (req, res) => {
  const users = await db.prepare('SELECT id, name, username, role, active FROM users ORDER BY role DESC, name').all();
  res.json({
    catalog: perms.CATALOG,
    users: await Promise.all(users.map(async (u) => ({ ...u, permissions: await perms.listFor(u.id) }))),
  });
});

// تعليم حساب كـ«حساب تجربة»: بيفضل موجود وبيشتغل عادي، بس بيتستبعد من التقارير والإحصائيات والغياب والتنبيهات
app.post('/api/admin/users/:id/test-account', perms.requirePerm('admin.employees.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT id, name, is_primary FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'الحساب مش موجود.' });
  if (u.is_primary && req.body?.is_test) return res.status(400).json({ error: 'الحساب الأساسي مش ممكن يكون حساب تجربة.' });
  const flag = req.body?.is_test ? 1 : 0;
  await db.prepare('UPDATE users SET is_test = ? WHERE id = ?').run(flag, id);
  await audit.record(req, {
    action: 'user.test_account', targetType: 'user', targetId: id, targetName: u.name,
    summaryAr: flag ? `علّم «${u.name}» كحساب تجربة (مستبعد من التقارير والإحصائيات)` : `رجّع «${u.name}» حساب عادي (بيتحسب في التقارير)`,
    summaryEn: flag ? `Marked "${u.name}" as a test account (excluded from reports and stats)` : `Turned "${u.name}" back into a normal account (counted in reports)`,
    details: { is_test: !!flag },
  });
  res.json({ ok: true, is_test: !!flag });
});

app.post('/api/admin/permissions', perms.requirePerm('admin.permissions.manage'), async (req, res) => {
  const userId = Number(req.body?.user_id);
  const key = String(req.body?.key || '');
  const granted = !!req.body?.granted;
  if (!perms.KEYS.includes(key)) return res.status(400).json({ error: 'مفتاح الصلاحية غير معروف.' });
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!target) return res.status(404).json({ error: 'الحساب مش موجود.' });

  if (!granted && key === 'admin.permissions.manage' && target.is_primary) {
    return res.status(400).json({ error: 'مينفعش تسحب إدارة الصلاحيات من الحساب الأساسي.' });
  }
  if (!granted && key === 'admin.permissions.manage') {
    if (userId === req.user.id) return res.status(400).json({ error: 'مينفعش تسحب من نفسك صلاحية إدارة الصلاحيات.' });
    const holders = await db.prepare(`SELECT COUNT(*) AS c FROM user_permissions up JOIN users u ON u.id = up.user_id
      WHERE up.permission_key = ? AND u.active = 1 AND u.role = 'admin' AND up.user_id <> ?`).get(key, userId).c;
    if (holders === 0) return res.status(400).json({ error: 'لازم يفضل أدمن واحد على الأقل عنده صلاحية إدارة الصلاحيات.' });
  }

  if (granted) await perms.grant(userId, key, req.user.id);
  if (key === 'attendance.anywhere') await loadTrialUsers();
  else await perms.revoke(userId, key);
  if (key === 'attendance.anywhere') await loadTrialUsers();
  const label = (perms.CATALOG.find((p) => p.key === key) || {}).label || key;
  const permDef = perms.CATALOG.find((p) => p.key === key) || {};
  await audit.record(req, {
    action: granted ? 'permission.grant' : 'permission.revoke',
    targetType: 'user', targetId: userId, targetName: target.name,
    summaryAr: `${granted ? 'منح' : 'سحب'} صلاحية «${permDef.label || key}» ${granted ? 'لـ' : 'من'} «${target.name}»`,
    summaryEn: `${granted ? 'Granted' : 'Revoked'} the permission "${permDef.label_en || key}" ${granted ? 'to' : 'from'} "${target.name}"`,
    details: { key, granted, label_ar: permDef.label || key, label_en: permDef.label_en || key },
  });
  await notify(userId,
    granted ? 'تم منحك صلاحية جديدة' : 'تم سحب صلاحية من حسابك',
    (req.lang === 'en' ? permDef.label_en : permDef.label) || label,
    granted ? 'You were granted a new permission' : 'A permission was removed from your account',
    permDef.label_en || label);
  res.json({ ok: true, permissions: await perms.listFor(userId) });
});

// ---------- تفضيلات المستخدم واللغة ----------
app.post('/api/lang', requireAuth, async (req, res) => {
  const lang = String(req.body?.lang || '').toLowerCase() === 'en' ? 'en' : 'ar';
  await db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(lang, req.user.id);
  req.user.lang = lang;
  res.json({ ok: true, lang });
});

app.post('/api/theme', requireAuth, async (req, res) => {
  const theme = ['light', 'dark', 'auto'].includes(String(req.body?.theme)) ? String(req.body.theme) : 'auto';
  await db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, req.user.id);
  req.user.theme = theme;
  res.json({ ok: true, theme });
});

app.get('/api/prefs', requireAuth, async (req, res) => {
  const u = await db.prepare('SELECT notify_requests, notify_geofence, notify_offline FROM users WHERE id = ?').get(req.user.id);
  res.json({
    prefs: {
      notify_requests: !!u.notify_requests,
      notify_geofence: !!u.notify_geofence,
      notify_offline: !!u.notify_offline,
    },
  });
});

app.post('/api/prefs', requireAuth, async (req, res) => {
  const b = req.body || {};
  const val = (k) => (b[k] === undefined ? null : (b[k] ? 1 : 0));
  const cur = await db.prepare('SELECT notify_requests, notify_geofence, notify_offline FROM users WHERE id = ?').get(req.user.id);
  await db.prepare('UPDATE users SET notify_requests = ?, notify_geofence = ?, notify_offline = ? WHERE id = ?')
    .run(
      val('notify_requests') === null ? cur.notify_requests : val('notify_requests'),
      val('notify_geofence') === null ? cur.notify_geofence : val('notify_geofence'),
      val('notify_offline') === null ? cur.notify_offline : val('notify_offline'),
      req.user.id,
    );
  res.json({ ok: true });
});

// ---------- تنبيهات المدير (مفيش حضور / تأخير) ----------
async function alertSettings() {
  return {
    enabled: (await getSetting('alerts.enabled')) !== '0',
    no_checkin_time: (await getSetting('alerts.no_checkin_time')) || '10:00',
    late_enabled: (await getSetting('alerts.late_enabled')) !== '0',
    late_after_min: Number(await getSetting('alerts.late_after_min')) || 15,
  };
}

async function managerIds() {
  const rows = await db.prepare(`SELECT DISTINCT up.user_id FROM user_permissions up
    JOIN users u ON u.id = up.user_id
    WHERE up.permission_key = 'admin.records.view_all' AND u.active = 1`).all();
  return rows.map((r) => Number(r.user_id));
}

async function alertOnce(kind, userId, workDate) {
  const info = await db.prepare(`INSERT INTO alert_log (kind, user_id, work_date, created_at) VALUES (?,?,?,?)
    ON CONFLICT (kind, user_id, work_date) DO NOTHING`).run(kind, userId, workDate, nowIso());
  return info.changes > 0;
}

/** فحص التنبيهات: بيشتغل كل شوية وبيسجّل تنبيه واحد لكل موظف في اليوم */
async function runAttendanceAlerts() {
  const cfg = await alertSettings();
  if (!cfg.enabled) return 0;
  const today = t.dayKey();
  if (!t.isWorkDay(today)) return 0;
  const nowHM = t.timeHM();
  const managers = await managerIds();
  if (!managers.length) return 0;
  const staff = await db.prepare("SELECT id, name FROM users WHERE active = 1 AND role <> 'admin' AND is_test = 0").all();
  let sent = 0;
  for (const e of staff) {
    const onLeave = await db.prepare(`SELECT 1 AS ok FROM leave_requests
      WHERE user_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?`).get(e.id, today, today);
    if (onLeave) continue;
    const rec = await db.prepare('SELECT check_in_at FROM attendance WHERE user_id = ? AND work_date = ?').get(e.id, today);

    if (!rec && nowHM >= cfg.no_checkin_time && await alertOnce('no_checkin', e.id, today)) {
      for (const m of managers) {
        await notify(m, 'موظف لسه مسجّلش حضور',
          `${e.name} لسه مسجّلش حضور النهاردة (المفروض قبل ${cfg.no_checkin_time}).`,
          'Employee has not checked in',
          `${e.name} has not checked in today (expected before ${cfg.no_checkin_time}).`);
      }
      sent += 1;
    }

    if (cfg.late_enabled && rec && rec.check_in_at) {
      const late = t.lateMinutes(rec.check_in_at, WORK_START);
      if (late >= cfg.late_after_min && await alertOnce('late', e.id, today)) {
        for (const m of managers) {
          await notify(m, 'موظف اتأخر النهاردة',
            `${e.name} سجّل حضور متأخر ${late} دقيقة (الحد ${cfg.late_after_min} دقيقة).`,
            'Employee was late today',
            `${e.name} checked in ${late} minutes late (limit ${cfg.late_after_min}).`);
        }
        sent += 1;
      }
    }
  }
  return sent;
}

// مواعيد العمل لكل حساب
app.get('/api/admin/users/:id/schedule', perms.requirePerm('admin.settings.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'الحساب مش موجود.' });
  res.json({ user: u, schedule: schedule.get(id), defaults: schedule.all().defaults });
});

app.post('/api/admin/users/:id/schedule', perms.requirePerm('admin.settings.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'الحساب مش موجود.' });
  const before = schedule.get(id);
  try {
    if (req.body && req.body.reset) await schedule.clear(id);
    else await schedule.set(id, { start: String(req.body?.start || ''), end: String(req.body?.end || ''), days: req.body?.days }, req.user.id);
  } catch (err) { return res.status(400).json({ error: err.message }); }
  const after = schedule.get(id);
  await audit.record(req, {
    action: 'schedule.update', targetType: 'user', targetId: id, targetName: u.name,
    summaryAr: req.body && req.body.reset
      ? `رجّع مواعيد «${u.name}» للافتراضي (${after.start} – ${after.end})`
      : `حدّد مواعيد «${u.name}»: من ${after.start} لـ ${after.end}، أيام ${after.days.join(',')}`,
    summaryEn: req.body && req.body.reset
      ? `Reset ${u.name}'s schedule to the default (${after.start} - ${after.end})`
      : `Set ${u.name}'s schedule: ${after.start} to ${after.end}, days ${after.days.join(',')}`,
    details: { before, after },
  });
  res.json({ ok: true, schedule: after });
});

app.get('/api/admin/settings', perms.requireAnyPerm(['admin.location.manage', 'admin.settings.manage']), async (req, res) => {
  res.json({
    default_radius: Number(await getSetting('geofence.radius_m')) || DEFAULT_RADIUS_M,
    alert_audience: (await getSetting('alerts.audience')) || 'admins',
    schedule_defaults: schedule.all().defaults,
    ...(await alertSettings()),
  });
});

app.post('/api/admin/settings', perms.requireAnyPerm(['admin.location.manage', 'admin.settings.manage']), async (req, res) => {
  if (req.body && req.body.schedule_defaults !== undefined) {
    if (!(await perms.has(req.user.id, 'admin.settings.manage'))) {
      return res.status(403).json({ error: 'مالكش صلاحية تعديل مواعيد العمل.' });
    }
    const sd = req.body.schedule_defaults || {};
    const before = schedule.all().defaults;
    try {
      await schedule.setDefaults({ start: String(sd.start || ''), end: String(sd.end || ''), days: sd.days });
    } catch (err) { return res.status(400).json({ error: err.message }); }
    const after = schedule.all().defaults;
    await audit.record(req, {
      action: 'schedule.defaults', targetType: 'settings', targetName: null,
      summaryAr: `عدّل المواعيد الافتراضية: من ${after.start} لـ ${after.end}، أيام ${after.days.join(',')}`,
      summaryEn: `Changed the default schedule: ${after.start} to ${after.end}, days ${after.days.join(',')}`,
      details: { before, after },
    });
    return res.json({ ok: true, schedule_defaults: after });
  }
  if (req.body && req.body.alerts !== undefined) {
    if (!(await perms.has(req.user.id, 'admin.settings.manage'))) {
      return res.status(403).json({ error: 'مالكش صلاحية تعديل إعدادات التنبيهات.' });
    }
    const a = req.body.alerts || {};
    const noCheckin = String(a.no_checkin_time || '').trim();
    const lateAfter = Math.round(Number(a.late_after_min));
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(noCheckin)) return res.status(400).json({ error: 'وقت التنبيه لازم يكون بصيغة HH:MM.' });
    if (!Number.isFinite(lateAfter) || lateAfter < 0 || lateAfter > 240) return res.status(400).json({ error: 'سماحية التأخير لازم تكون بين ٠ و٢٤٠ دقيقة.' });
    const before = await alertSettings();
    await setSetting('alerts.enabled', a.enabled ? '1' : '0');
    await setSetting('alerts.no_checkin_time', noCheckin);
    await setSetting('alerts.late_enabled', a.late_enabled ? '1' : '0');
    await setSetting('alerts.late_after_min', String(lateAfter));
    const after = await alertSettings();
    await audit.record(req, {
      action: 'settings.update', targetType: 'settings', targetName: null,
      summaryAr: `عدّل إعدادات تنبيهات المدير: تنبيه عدم الحضور ${after.no_checkin_time} (${after.enabled ? 'مفعّل' : 'متوقف'})، حد التأخير ${after.late_after_min} دقيقة (${after.late_enabled ? 'مفعّل' : 'متوقف'})`,
      summaryEn: `Changed manager alert settings: no-check-in alert at ${after.no_checkin_time} (${after.enabled ? 'on' : 'off'}), lateness threshold ${after.late_after_min} minutes (${after.late_enabled ? 'on' : 'off'})`,
      details: { before, after },
    });
    return res.json({ ok: true, ...after });
  }

  const radius = Math.round(Number(req.body?.default_radius));
  const audience = String(req.body?.alert_audience || 'admins');
  if (!Number.isFinite(radius) || radius < 20 || radius > 20000) {
    return res.status(400).json({ error: 'نصف القطر لازم يكون بين ٢٠ و٢٠٠٠٠ متر.' });
  }
  if (!['admins', 'both'].includes(audience)) return res.status(400).json({ error: 'الإجراء غير معروف.' });
  const oldRadius = Number(await getSetting('geofence.radius_m')) || DEFAULT_RADIUS_M;
  const oldAudience = (await getSetting('alerts.audience')) || 'admins';
  await setSetting('geofence.radius_m', radius);
  await setSetting('alerts.audience', audience);
  if (oldRadius !== radius || oldAudience !== audience) {
    await audit.record(req, {
      action: 'settings.update', targetType: 'settings', targetId: null, targetName: null,
      summaryAr: `عدّل إعدادات الحضور: نطاق العمل ${oldRadius}م ← ${radius}م، مستقبل التنبيهات ${oldAudience === 'both' ? 'الأدمن والموظف' : 'الأدمن بس'} ← ${audience === 'both' ? 'الأدمن والموظف' : 'الأدمن بس'}`,
      summaryEn: `Changed attendance settings: work radius ${oldRadius}m to ${radius}m, alert audience ${oldAudience === 'both' ? 'admins and employee' : 'admins only'} to ${audience === 'both' ? 'admins and employee' : 'admins only'}`,
      details: { from: { radius: oldRadius, audience: oldAudience }, to: { radius, audience } },
    });
  }
  res.json({ ok: true, default_radius: radius, alert_audience: audience });
});

// ---------- الكشف الشهري والتصدير ----------
const MONTH_RE = /^\d{4}-\d{2}$/;

async function buildReport(userId, month) {
  const user = await db.prepare('SELECT id, name, username, employee_code, job_title, department, created_at FROM users WHERE id = ?').get(userId);
  if (!user) return null;
  const rows = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date LIKE ? ORDER BY work_date').all(userId, `${month}-%`);
  const byDate = new Map(rows.map((r) => [r.work_date, r]));
  const leaveSet = await approvedLeaveDays(userId, month);
  const summary = await monthSummary(userId, month);
  const today = t.dayKey();
  const joined = user.created_at ? t.dayKey(new Date(user.created_at)) : `${month}-01`;
  const days = [];
  for (const day of t.monthDays(month)) {
    if (day > today) continue;
    if (day < joined) continue; // الأيام اللي قبل إنشاء الحساب مش غياب
    const rec = byDate.get(day);
    const workDay = schedule.isWorkDay(userId, day);
    let status = 'weekend';
    if (workDay) {
      if (rec && rec.check_in_at) status = rec.check_out_at ? 'present' : 'open';
      else if (leaveSet.has(day)) status = 'leave';
      else if (day === today) status = 'pending'; // اليوم لسه ما خلصش
      else status = 'absent';
    }
    const view = recordView(rec);
    days.push({
      date: day,
      weekday: new Date(`${day}T12:00:00Z`).getUTCDay(),
      work_day: workDay,
      status,
      check_in: view ? view.check_in : null,
      check_out: view ? view.check_out : null,
      net_hours: view ? view.net_hours : null,
      late_minutes: view ? view.late_minutes : 0,
      early_leave_minutes: view ? view.early_leave_minutes : 0,
      overtime_approved: view ? view.overtime_approved : false,
      note: rec ? rec.note : null,
    });
  }
  return { user, month, days, summary };
}

app.get('/api/admin/report', perms.requirePerm('admin.reports.view'), async (req, res) => {
  const month = MONTH_RE.test(String(req.query.month || '')) ? String(req.query.month) : t.monthKey();
  const userId = Number(req.query.user_id);
  if (!Number.isFinite(userId) || userId <= 0) return res.status(400).json({ error: 'اختار الموظف.' });
  const report = await buildReport(userId, month);
  if (!report) return res.status(404).json({ error: 'الموظف مش موجود.' });
  const employees = await db.prepare('SELECT id, name, employee_code, active, is_test FROM users WHERE is_test = 0 ORDER BY name').all();
  res.json({ ...report, employees });
});

app.get('/api/admin/report.xlsx', perms.requirePerm('admin.reports.view'), async (req, res) => {
  const month = MONTH_RE.test(String(req.query.month || '')) ? String(req.query.month) : t.monthKey();
  const userId = Number(req.query.user_id);
  if (!Number.isFinite(userId) || userId <= 0) return res.status(400).json({ error: 'اختار الموظف.' });
  const report = await buildReport(userId, month);
  if (!report) return res.status(404).json({ error: 'الموظف مش موجود.' });
  const en = req.lang === 'en';
  const L = (ar, enText) => (en ? enText : ar);
  const STATUS = {
    ar: { present: 'حاضر', open: 'من غير انصراف', absent: 'غائب', leave: 'إجازة', weekend: 'راحة أسبوعية', pending: 'لسه مسجّلش' },
    en: { present: 'Present', open: 'No check-out', absent: 'Absent', leave: 'Leave', weekend: 'Weekend', pending: 'Not yet' },
  }[en ? 'en' : 'ar'];

  const rows = [];
  rows.push([{ v: L('كشف حضور شهري', 'Monthly attendance report'), bold: true }]);
  rows.push([{ v: L('الموظف', 'Employee'), bold: true }, { v: report.user.name }]);
  rows.push([{ v: L('الكود', 'Code'), bold: true }, { v: report.user.employee_code || '—' }]);
  rows.push([{ v: L('الشهر', 'Month'), bold: true }, { v: month }]);
  rows.push([]);
  rows.push([{ v: L('اليوم', 'Date'), bold: true }, { v: L('الحالة', 'Status'), bold: true }, { v: L('حضور', 'In'), bold: true },
    { v: L('انصراف', 'Out'), bold: true }, { v: L('صافي الساعات', 'Net hours'), bold: true },
    { v: L('تأخير (دقيقة)', 'Late (min)'), bold: true }, { v: L('إضافي معتمد', 'Overtime approved'), bold: true },
    { v: L('ملاحظة', 'Note'), bold: true }]);
  for (const d of report.days) {
    rows.push([
      { v: d.date },
      { v: STATUS[d.status] || d.status },
      { v: d.check_in || '' },
      { v: d.check_out || '' },
      { v: d.net_hours == null ? '' : d.net_hours, type: 'n' },
      { v: d.late_minutes || 0, type: 'n' },
      { v: d.overtime_approved ? L('نعم', 'Yes') : L('لا', 'No') },
      { v: d.note || '' },
    ]);
  }
  rows.push([]);
  const s = report.summary;
  rows.push([{ v: L('حاضر', 'Present days'), bold: true }, { v: s.present_days, type: 'n' }, { v: L('غائب', 'Absent days'), bold: true }, { v: s.absent_days, type: 'n' }]);
  rows.push([{ v: L('إجازة', 'Leave days'), bold: true }, { v: s.leave_days, type: 'n' }, { v: L('أيام تأخير', 'Late days'), bold: true }, { v: s.late_days, type: 'n' }]);
  rows.push([{ v: L('صافي ساعات العمل', 'Net hours'), bold: true }, { v: s.net_hours, type: 'n' }, { v: L('إضافي معتمد (ساعات)', 'Approved overtime (h)'), bold: true }, { v: s.overtime_approved_hours, type: 'n' }]);

  const buf = buildWorkbook(rows, {
    rtl: !en,
    sheetName: L('كشف الحضور', 'Attendance'),
    widths: [14, 16, 10, 10, 13, 13, 16, 30],
  });
  const safeName = String(report.user.username || 'employee').replace(/[^a-zA-Z0-9_-]/g, '');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-${safeName}-${month}.xlsx"`);
  res.send(buf);
});

// ---------- الموقع المباشر والنطاق الجغرافي ----------
const DEFAULT_RADIUS_M = 100;
const GEOFENCE_MIN_OUT_PINGS = 2;
const GEOFENCE_GRACE_SECONDS = 60;
const STALE_PING_SECONDS = 300;        // بعد ٥ دقايق من غير قراءة بنعتبر الاتصال اتقطع
const OFFLINE_CHECK_MS = 60 * 1000;    // فحص دوري للاتصالات المقطوعة

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

async function getSetting(key) {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

async function setSetting(key, value) {
  await db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
    .run(key, value === null ? null : String(value));
}

async function siteArea() {
  const latRaw = await getSetting('geofence.lat');
  const lngRaw = await getSetting('geofence.lng');
  if (latRaw === null || lngRaw === null) return null;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  const radius = Number(await getSetting('geofence.radius_m')) || DEFAULT_RADIUS_M;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, radius_m: radius, source: 'site' };
}

/** كل أماكن العمل المسموحة (أكتر من موقع) */
async function allZones() {
  const rows = await db.prepare('SELECT * FROM work_zones ORDER BY id').all();
  return rows.map((z) => ({ id: z.id, name: z.name, lat: Number(z.lat), lng: Number(z.lng), radius_m: Number(z.radius_m) }));
}

/** هل النقطة جوه أي مكان مسموح؟ وبترجع أقرب مكان والمسافة */
async function zoneCheck(lat, lng) {
  const zones = await allZones();
  // التحقق المكاني بيشتغل بس لما الأدمن يحدد أماكن عمل على الخريطة.
  // الإعداد القديم (نصف القطر) بيفضل للتنبيهات بس، عشان مفيش موظف يتقفل على إحداثيات قديمة.
  if (!zones.length) return { configured: false, inside: true, nearest: null, distance: null };
  let best = null;
  for (const z of zones) {
    const d = Math.round(distanceMeters(z.lat, z.lng, lat, lng));
    if (!best || d - z.radius_m < best.distance - best.radius) best = { zone: z, distance: d, radius: z.radius_m };
    if (d <= z.radius_m) return { configured: true, inside: true, nearest: z, distance: d };
  }
  return { configured: true, inside: false, nearest: best ? best.zone : null, distance: best ? best.distance : null };
}

async function areaFor(userId) {
  const row = await db.prepare('SELECT lat, lng, radius_m FROM work_areas WHERE user_id = ?').get(userId);
  if (row) return { lat: Number(row.lat), lng: Number(row.lng), radius_m: Number(row.radius_m), source: 'employee' };
  return siteArea();
}

function mapUrl(lat, lng) {
  return `https://maps.google.com/?q=${lat},${lng}`;
}

/** وقت القراءة: بنقبل وقت العميل (للقراءات اللي اتخزنت أوفلاين) بحدود معقولة */
function clampPingTime(raw) {
  const now = Date.now();
  if (!raw) return new Date(now).toISOString();
  const ts = new Date(raw).getTime();
  if (!Number.isFinite(ts)) return new Date(now).toISOString();
  const min = now - 12 * 60 * 60 * 1000;
  return new Date(Math.min(Math.max(ts, min), now)).toISOString();
}

async function adminsWithLocationPerm() {
  return db.prepare(`SELECT DISTINCT u.id FROM user_permissions up JOIN users u ON u.id = up.user_id
    WHERE up.permission_key IN ('admin.records.view_all', 'admin.location.manage') AND u.active = 1`).all();
}

/** فحص دوري: موظف لسه مسجّل حضور بس قراءاته وقفت → إشعار للأدمن */
async function checkOfflineShifts() {
  const cutoff = new Date(Date.now() - STALE_PING_SECONDS * 1000).toISOString();
  const rows = await db.prepare(`SELECT a.id, a.user_id, a.check_in_at, a.last_ping_at, u.name
    FROM attendance a JOIN users u ON u.id = a.user_id
    WHERE a.work_date = ? AND a.check_in_at IS NOT NULL AND a.check_out_at IS NULL AND u.is_test = 0
      AND a.offline_alerted_at IS NULL
      AND (a.last_ping_at < ? OR (a.last_ping_at IS NULL AND a.check_in_at < ?))`).all(t.dayKey(), cutoff, cutoff);
  if (!rows.length) return;
  const admins = await adminsWithLocationPerm();
  for (const r of rows) {
    const when = r.last_ping_at ? `آخر قراءة كانت ${t.time12(new Date(r.last_ping_at))}` : 'مفيش أي قراءة موقع من ساعة الحضور';
    for (const admin of admins) {
      await notify(admin.id,
        'انقطع الاتصال', `${r.name} لسه مسجّل حضور بس مفيش قراءات موقع من أكتر من ٥ دقايق — ${when}.`,
        'Connection lost', `${r.name} is still checked in but there have been no location readings for over 5 minutes — ${when}.`, 'offline');
    }
    await db.prepare('UPDATE attendance SET offline_alerted_at = ? WHERE id = ?').run(new Date().toISOString(), r.id);
  }
}

app.get('/api/location/status', requireAuth, async (req, res) => {
  const rec = await getRecord(req.user.id, t.dayKey());
  res.json({
    can_track: await perms.has(req.user.id, 'attendance.location_track'),
    tracking_active: !!(rec && rec.check_in_at && !rec.check_out_at),
    attendance_id: rec ? rec.id : null,
    area: await areaFor(req.user.id),
    ping_seconds: 30,
  });
});

app.post('/api/location/ping', perms.requirePerm('attendance.location_track'), async (req, res) => {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  const accuracy = req.body?.accuracy === undefined || req.body?.accuracy === null ? null : Number(req.body.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: 'إحداثيات غير صحيحة.' });
  }

  const rec = await getRecord(req.user.id, t.dayKey());
  if (!rec || !rec.check_in_at) return res.status(409).json({ error: 'مش مسجّل حضور النهاردة، التتبّع مش شغال.' });
  if (rec.check_out_at) return res.status(409).json({ error: 'انت مسجّل انصراف، التتبّع وقف.' });

  const trialMode = await perms.has(req.user.id, 'attendance.anywhere');
  const area = await areaFor(req.user.id);
  let distance = null;
  let inRange = null;
  if (area) {
    distance = distanceMeters(area.lat, area.lng, lat, lng);
    inRange = trialMode ? null : distance <= area.radius_m; // وضع التجربة: مفيش تحذير خروج من النطاق
  }

  const at = clampPingTime(req.body?.recorded_at);
  await db.prepare(`INSERT INTO location_pings (attendance_id, user_id, lat, lng, accuracy, distance_m, in_range, recorded_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(rec.id, req.user.id, lat, lng, accuracy, distance, inRange === null ? null : (inRange ? 1 : 0), at);

  await db.prepare('UPDATE attendance SET last_ping_at = ?, offline_alerted_at = NULL WHERE id = ?').run(at, rec.id);

  let alerted = false;
  if (inRange === false && !trialMode) {
    const outSince = rec.geofence_out_since || at;
    const outCount = Number(rec.geofence_out_count || 0) + 1;
    await db.prepare('UPDATE attendance SET geofence_out_since = ?, geofence_out_count = ? WHERE id = ?').run(outSince, outCount, rec.id);
    const elapsedSec = (Date.now() - new Date(outSince).getTime()) / 1000;
    if (!rec.geofence_alerted_at && outCount >= GEOFENCE_MIN_OUT_PINGS && elapsedSec >= GEOFENCE_GRACE_SECONDS) {
      const admins = await db.prepare(`SELECT DISTINCT u.id FROM user_permissions up JOIN users u ON u.id = up.user_id
        WHERE up.permission_key IN ('admin.records.view_all', 'admin.location.manage') AND u.active = 1`).all();
      for (const admin of admins) {
        await notify(admin.id,
          'خارج النطاق', `${req.user.name} خرج من نطاق العمل الساعة ${t.time12(new Date(at))}، بعيد عن المركز ${distance} متر (المسموح ${area.radius_m} متر).`,
          'Outside the work area', `${req.user.name} left the work area at ${t.time12(new Date(at))}, ${distance} m from the centre (allowed ${area.radius_m} m).`, 'geofence');
      }
      if ((await getSetting('alerts.audience')) === 'both') {
        await notify(req.user.id,
          'خارج النطاق', `انت بره نطاق العمل، بعيد عن المركز ${distance} متر (المسموح ${area.radius_m} متر).`,
          'Outside the work area', `You are outside the work area, ${distance} m from the centre (allowed ${area.radius_m} m).`, 'geofence');
      }
      await db.prepare('UPDATE attendance SET geofence_alerted_at = ? WHERE id = ?').run(at, rec.id);
      alerted = true;
    }
  } else if (inRange === true && (rec.geofence_out_since || rec.geofence_alerted_at)) {
    await db.prepare('UPDATE attendance SET geofence_out_since = NULL, geofence_out_count = 0, geofence_alerted_at = NULL WHERE id = ?').run(rec.id);
  }

  res.json({ ok: true, in_range: inRange, distance_m: distance, radius_m: area ? area.radius_m : null, alerted });
});

app.get('/api/admin/location', perms.requirePerm('admin.records.view_all'), async (req, res) => {
  const today = t.dayKey();
  const rows = await db.prepare(`SELECT a.id AS attendance_id, a.user_id, a.check_in_at, a.check_out_at, a.geofence_out_since,
      u.name, u.employee_code, u.job_title
    FROM attendance a JOIN users u ON u.id = a.user_id
    WHERE a.work_date = ? AND a.check_in_at IS NOT NULL AND a.check_out_at IS NULL
    ORDER BY u.name`).all(today);

  const out = [];
  for (const r of rows) {
    const last = await db.prepare(`SELECT lat, lng, accuracy, distance_m, in_range, recorded_at FROM location_pings
      WHERE attendance_id = ? ORDER BY recorded_at DESC LIMIT 1`).get(r.attendance_id);
    const count = await db.prepare('SELECT COUNT(*) AS c FROM location_pings WHERE attendance_id = ?').get(r.attendance_id);
    out.push({
      attendance_id: r.attendance_id,
      user_id: r.user_id,
      name: r.name,
      employee_code: r.employee_code,
      job_title: r.job_title,
      check_in: t.time12(new Date(r.check_in_at)),
      ping_count: Number(count.c),
      trial_mode: await perms.has(r.user_id, 'attendance.anywhere'),
      out_of_range: !!(r.geofence_out_since && (!last || last.in_range === 0)),
      offline: last ? (Date.now() - new Date(last.recorded_at).getTime()) / 1000 > STALE_PING_SECONDS : true,
      stale_seconds: last ? Math.round((Date.now() - new Date(last.recorded_at).getTime()) / 1000) : null,
      area: await areaFor(r.user_id),
      last: last ? {
        lat: last.lat,
        lng: last.lng,
        accuracy: last.accuracy,
        distance_m: last.distance_m,
        in_range: last.in_range,
        recorded_at: last.recorded_at,
        seconds_ago: Math.max(0, Math.round((Date.now() - new Date(last.recorded_at).getTime()) / 1000)),
        map_url: mapUrl(last.lat, last.lng),
      } : null,
    });
  }
  res.json({ date: today, default_area: await siteArea(), rows: out });
});

app.get('/api/admin/location/:attendanceId', perms.requirePerm('admin.records.view_all'), async (req, res) => {
  const id = Number(req.params.attendanceId);
  const rec = await db.prepare(`SELECT a.*, u.name, u.employee_code FROM attendance a JOIN users u ON u.id = a.user_id WHERE a.id = ?`).get(id);
  if (!rec) return res.status(404).json({ error: 'السجل مش موجود.' });
  const pings = await db.prepare(`SELECT lat, lng, accuracy, distance_m, in_range, recorded_at FROM location_pings
    WHERE attendance_id = ? ORDER BY recorded_at ASC`).all(id);
  res.json({
    attendance: {
      id: rec.id, name: rec.name, employee_code: rec.employee_code, work_date: rec.work_date,
      check_in_at: rec.check_in_at, check_out_at: rec.check_out_at,
    },
    area: await areaFor(rec.user_id),
    pings: pings.map((p) => ({ ...p, map_url: mapUrl(p.lat, p.lng) })),
  });
});

app.get('/api/admin/work-areas', perms.requirePerm('admin.location.manage'), async (req, res) => {
  const users = await db.prepare('SELECT id, name, username, role, active FROM users ORDER BY role DESC, name').all();
  const rows = await Promise.all(users.map(async (u) => ({
    ...u,
    area: await areaFor(u.id),
    override: !!(await db.prepare('SELECT 1 AS ok FROM work_areas WHERE user_id = ?').get(u.id)),
  })));
  res.json({
    default_area: await siteArea(),
    default_radius: Number(await getSetting('geofence.radius_m')) || DEFAULT_RADIUS_M,
    users: rows,
  });
});

app.post('/api/admin/work-areas', perms.requirePerm('admin.location.manage'), async (req, res) => {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  const radius = Math.round(Number(req.body?.radius_m || DEFAULT_RADIUS_M));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: 'إحداثيات غير صحيحة.' });
  }
  if (!Number.isFinite(radius) || radius < 20 || radius > 20000) {
    return res.status(400).json({ error: 'نصف القطر لازم يكون بين ٢٠ و٢٠٠٠٠ متر.' });
  }
  const target = req.body?.user_id;
  if (target === null || target === undefined || target === '') {
    await setSetting('geofence.lat', lat);
    await setSetting('geofence.lng', lng);
    await setSetting('geofence.radius_m', radius);
    await audit.record(req, {
      action: 'settings.update', targetType: 'settings', targetName: null,
      summaryAr: `حدّد نطاق العمل العام على ${lat.toFixed(5)}, ${lng.toFixed(5)} بنصف قطر ${radius} متر`,
      summaryEn: `Set the default work area to ${lat.toFixed(5)}, ${lng.toFixed(5)} with a ${radius} metre radius`,
      details: { lat, lng, radius_m: radius, scope: 'default' },
    });
    return res.json({ ok: true, default_area: await siteArea() });
  }
  const userId = Number(target);
  const target_user = await db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!target_user) return res.status(404).json({ error: 'الحساب مش موجود.' });
  await db.prepare(`INSERT INTO work_areas (user_id, lat, lng, radius_m, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT (user_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, radius_m = excluded.radius_m, updated_at = excluded.updated_at`)
    .run(userId, lat, lng, radius, new Date().toISOString());
  await audit.record(req, {
    action: 'settings.update', targetType: 'user', targetId: userId, targetName: target_user.name,
    summaryAr: `خصّص نطاق عمل لـ «${target_user.name}» على ${lat.toFixed(5)}, ${lng.toFixed(5)} بنصف قطر ${radius} متر`,
    summaryEn: `Set a custom work area for "${target_user.name}" at ${lat.toFixed(5)}, ${lng.toFixed(5)} with a ${radius} metre radius`,
    details: { lat, lng, radius_m: radius, scope: 'user' },
  });
  res.json({ ok: true, area: await areaFor(userId) });
});

app.delete('/api/admin/work-areas/:userId', perms.requirePerm('admin.location.manage'), async (req, res) => {
  const uid = Number(req.params.userId);
  const target = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(uid);
  await db.prepare('DELETE FROM work_areas WHERE user_id = ?').run(uid);
  await audit.record(req, {
    action: 'settings.update', targetType: 'user', targetId: uid, targetName: target ? target.name : null,
    summaryAr: `شال نطاق العمل المخصص ${target ? `لـ «${target.name}»` : ''} ورجّعه للنطاق العام`,
    summaryEn: `Removed the custom work area${target ? ` for "${target.name}"` : ''} and fell back to the default`,
    details: { scope: 'user', cleared: true },
  });
  res.json({ ok: true });
});

// ---------- المحادثة بين الموظف والإدارة ----------
app.get('/api/chat', perms.requirePerm('chat.send'), async (req, res) => {
  const rows = await db.prepare('SELECT * FROM chat_messages WHERE thread_user = ? ORDER BY created_at LIMIT 200').all(req.user.id);
  await db.prepare('UPDATE chat_messages SET read_by_user = 1 WHERE thread_user = ? AND read_by_user = 0').run(req.user.id);
  res.json({ messages: rows.map((m) => ({ id: m.id, from: m.from_name, admin: !!m.from_admin, body: m.body, at: m.created_at })) });
});

app.post('/api/chat', perms.requirePerm('chat.send'), async (req, res) => {
  const body = String(req.body?.body || '').trim().slice(0, 2000);
  if (body.length < 1) return res.status(400).json({ error: 'اكتب رسالتك.' });
  const info = await db.prepare(`INSERT INTO chat_messages (thread_user, from_id, from_name, from_admin, body, created_at)
    VALUES (?,?,?,?,?,?)`).run(req.user.id, req.user.id, req.user.name, 0, body, nowIso());
  const admins = await db.prepare(`SELECT DISTINCT up.user_id FROM user_permissions up JOIN users u ON u.id = up.user_id
    WHERE up.permission_key = 'admin.chat.manage' AND u.active = 1`).all();
  for (const a of admins) {
    await notify(a.user_id, 'رسالة جديدة من موظف', `${req.user.name}: ${body.slice(0, 120)}`, 'New message from an employee', `${req.user.name}: ${body.slice(0, 120)}`);
  }
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.get('/api/admin/chat/threads', perms.requirePerm('admin.chat.manage'), async (req, res) => {
  const rows = await db.prepare(`SELECT c.thread_user, u.name, MAX(c.created_at) AS last_at,
      COUNT(*) FILTER (WHERE c.read_by_admin = 0 AND c.from_admin = 0) AS unread,
      (SELECT body FROM chat_messages x WHERE x.thread_user = c.thread_user ORDER BY x.created_at DESC LIMIT 1) AS last_body
    FROM chat_messages c JOIN users u ON u.id = c.thread_user
    GROUP BY c.thread_user, u.name ORDER BY last_at DESC`).all();
  res.json({ threads: rows.map((r) => ({ user_id: r.thread_user, name: r.name, last_at: r.last_at, last_body: r.last_body, unread: Number(r.unread) })) });
});

app.get('/api/admin/chat/:userId', perms.requirePerm('admin.chat.manage'), async (req, res) => {
  const userId = Number(req.params.userId);
  const user = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ error: 'الحساب مش موجود.' });
  const rows = await db.prepare('SELECT * FROM chat_messages WHERE thread_user = ? ORDER BY created_at LIMIT 300').all(userId);
  await db.prepare('UPDATE chat_messages SET read_by_admin = 1 WHERE thread_user = ? AND read_by_admin = 0').run(userId);
  res.json({ user, messages: rows.map((m) => ({ id: m.id, from: m.from_name, admin: !!m.from_admin, body: m.body, at: m.created_at })) });
});

app.post('/api/admin/chat/:userId', perms.requirePerm('admin.chat.manage'), async (req, res) => {
  const userId = Number(req.params.userId);
  const user = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ error: 'الحساب مش موجود.' });
  const body = String(req.body?.body || '').trim().slice(0, 2000);
  if (body.length < 1) return res.status(400).json({ error: 'اكتب رسالتك.' });
  const info = await db.prepare(`INSERT INTO chat_messages (thread_user, from_id, from_name, from_admin, body, created_at, read_by_admin)
    VALUES (?,?,?,?,?,?,1)`).run(userId, req.user.id, req.user.name, 1, body, nowIso());
  await notify(userId, 'رد من الإدارة', body.slice(0, 160), 'Reply from HR', body.slice(0, 160));
  await audit.record(req, {
    action: 'chat.reply', targetType: 'user', targetId: userId, targetName: user.name,
    summaryAr: `رد على محادثة «${user.name}»: ${body.slice(0, 80)}`,
    summaryEn: `Replied to "${user.name}": ${body.slice(0, 80)}`,
    details: { message_id: Number(info.lastInsertRowid) },
  });
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

// ---------- ملاحظات الإدارة وإعلانات عامة ----------
app.get('/api/notes', requireAuth, async (req, res) => {
  const rows = await db.prepare(`SELECT * FROM notes WHERE to_id = ? OR to_id IS NULL ORDER BY created_at DESC LIMIT 50`).all(req.user.id);
  res.json({
    notes: rows.map((n) => ({
      id: n.id, from: n.from_name, broadcast: n.to_id === null,
      body: n.body, at: n.created_at, read: !!n.read_at,
    })),
    unread: rows.filter((n) => !n.read_at).length,
  });
});

app.post('/api/notes/read', requireAuth, async (req, res) => {
  const id = Number(req.body?.id);
  if (!id) return res.status(400).json({ error: 'اختار الملاحظة.' });
  await db.prepare('UPDATE notes SET read_at = ? WHERE id = ? AND (to_id = ? OR to_id IS NULL) AND read_at IS NULL')
    .run(nowIso(), id, req.user.id);
  res.json({ ok: true });
});

app.get('/api/admin/notes', perms.requireAnyPerm(['admin.employees.manage', 'admin.day.review']), async (req, res) => {
  const rows = await db.prepare('SELECT * FROM notes ORDER BY created_at DESC LIMIT 100').all();
  const users = await db.prepare('SELECT id, name, role, active FROM users ORDER BY name').all();
  res.json({
    users,
    notes: rows.map((n) => ({
      id: n.id, from: n.from_name, to_id: n.to_id,
      to_name: n.to_id ? ((users.find((u) => u.id === n.to_id) || {}).name || '—') : null,
      body: n.body, at: n.created_at, read: !!n.read_at,
    })),
  });
});

app.post('/api/admin/notes', perms.requireAnyPerm(['admin.employees.manage', 'admin.day.review']), async (req, res) => {
  const body = String(req.body?.body || '').trim().slice(0, 2000);
  const toId = req.body?.to_id === null || req.body?.to_id === undefined || req.body?.to_id === '' ? null : Number(req.body.to_id);
  if (body.length < 2) return res.status(400).json({ error: 'اكتب نص الملاحظة.' });
  let target = null;
  if (toId !== null) {
    target = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(toId);
    if (!target) return res.status(404).json({ error: 'الحساب مش موجود.' });
  }
  const info = await db.prepare('INSERT INTO notes (from_id, from_name, to_id, body, created_at) VALUES (?,?,?,?,?)')
    .run(req.user.id, req.user.name, toId, body, nowIso());
  const noteId = Number(info.lastInsertRowid);
  if (target) {
    await notify(target.id, 'ملاحظة من الإدارة', body.slice(0, 160), 'Note from management', body.slice(0, 160));
  } else {
    const staff = await db.prepare("SELECT id FROM users WHERE active = 1 AND role <> 'admin'").all();
    for (const u of staff) await notify(u.id, 'إعلان من الإدارة', body.slice(0, 160), 'Announcement from management', body.slice(0, 160));
  }
  await audit.record(req, {
    action: 'note.create', targetType: 'user', targetId: toId, targetName: target ? target.name : null,
    summaryAr: target ? `كتب ملاحظة لـ «${target.name}»: ${body.slice(0, 80)}` : `نشر إعلان لكل الموظفين: ${body.slice(0, 80)}`,
    summaryEn: target ? `Wrote a note to "${target.name}": ${body.slice(0, 80)}` : `Posted an announcement to all employees: ${body.slice(0, 80)}`,
    details: { note_id: noteId, broadcast: toId === null },
  });
  res.status(201).json({ ok: true, id: noteId });
});

app.delete('/api/admin/notes/:id', perms.requireAnyPerm(['admin.employees.manage', 'admin.day.review']), async (req, res) => {
  const id = Number(req.params.id);
  const note = await db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!note) return res.status(404).json({ error: 'الملاحظة مش موجودة.' });
  await db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  await audit.record(req, {
    action: 'note.delete', targetType: 'user', targetId: note.to_id, targetName: null,
    summaryAr: `حذف ${note.to_id ? 'ملاحظة' : 'إعلان'}: ${note.body.slice(0, 80)}`,
    summaryEn: `Deleted a ${note.to_id ? 'note' : 'announcement'}: ${note.body.slice(0, 80)}`,
    details: { note_id: id, body: note.body },
  });
  res.json({ ok: true });
});

// ---------- مسار الموظف في يوم ----------
app.get('/api/admin/path', perms.requirePerm('admin.records.view_all'), async (req, res) => {
  const userId = Number(req.query.user_id);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : t.dayKey();
  if (!Number.isFinite(userId) || userId <= 0) return res.status(400).json({ error: 'اختار الموظف.' });
  const user = await db.prepare('SELECT id, name, username FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ error: 'الموظف مش موجود.' });
  const rec = await db.prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date = ?').get(userId, date);
  const rows = rec ? await db.prepare(`SELECT lat, lng, accuracy, distance_m, in_range, recorded_at FROM location_pings
    WHERE attendance_id = ? ORDER BY recorded_at`).all(rec.id) : [];
  const zones = await allZones();
  res.json({
    user, date,
    check_in: rec ? recordView(rec).check_in : null,
    check_out: rec ? recordView(rec).check_out : null,
    zones,
    points: rows.map((r) => ({
      lat: Number(r.lat), lng: Number(r.lng), at: r.recorded_at,
      time: t.time12(new Date(r.recorded_at)),
      distance_m: r.distance_m == null ? null : Number(r.distance_m),
      in_range: r.in_range === null ? null : !!r.in_range,
    })),
  });
});

// ---------- أماكن العمل المسموحة (أكتر من موقع) ----------
app.get('/api/admin/zones', perms.requireAnyPerm(['admin.location.manage', 'admin.branches.manage']), async (req, res) => {
  res.json({ zones: await allZones(), default_area: await siteArea() });
});

app.post('/api/admin/zones', perms.requireAnyPerm(['admin.location.manage', 'admin.branches.manage']), async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60) || 'مكان عمل';
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  const radius = Math.round(Number(req.body?.radius_m || 100));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: 'إحداثيات غير صحيحة.' });
  }
  if (!Number.isFinite(radius) || radius < 20 || radius > 120) {
    return res.status(400).json({ error: 'نصف القطر لازم يكون بين ٢٠ و١٢٠ متر.' });
  }
  const info = await db.prepare(`INSERT INTO work_zones (name, lat, lng, radius_m, created_by, created_at) VALUES (?,?,?,?,?,?)`)
    .run(name, lat, lng, radius, req.user.id, nowIso());
  await audit.record(req, {
    action: 'zone.create', targetType: 'settings', targetName: name,
    summaryAr: `أضاف مكان عمل «${name}» على ${lat.toFixed(5)}, ${lng.toFixed(5)} بنصف قطر ${radius} متر`,
    summaryEn: `Added work location "${name}" at ${lat.toFixed(5)}, ${lng.toFixed(5)} with a ${radius} metre radius`,
    details: { lat, lng, radius_m: radius },
  });
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid), zones: await allZones() });
});

app.delete('/api/admin/zones/:id', perms.requireAnyPerm(['admin.location.manage', 'admin.branches.manage']), async (req, res) => {
  const id = Number(req.params.id);
  const zone = await db.prepare('SELECT * FROM work_zones WHERE id = ?').get(id);
  if (!zone) return res.status(404).json({ error: 'المكان مش موجود.' });
  await db.prepare('DELETE FROM work_zones WHERE id = ?').run(id);
  await audit.record(req, {
    action: 'zone.delete', targetType: 'settings', targetName: zone.name,
    summaryAr: `حذف مكان عمل «${zone.name}»`,
    summaryEn: `Deleted work location "${zone.name}"`,
    details: { lat: Number(zone.lat), lng: Number(zone.lng), radius_m: Number(zone.radius_m) },
  });
  res.json({ ok: true, zones: await allZones() });
});

// ---------- إدارة أجهزة الحسابات ----------
app.get('/api/admin/devices', perms.requirePerm('admin.devices.manage'), async (req, res) => {
  const rows = await db.prepare(`SELECT d.*, u.name AS user_name, u.username FROM devices d
    JOIN users u ON u.id = d.user_id ORDER BY u.name, d.last_seen_at DESC`).all();
  res.json({ devices: rows.map((d) => ({ ...d, bound: !!d.bound })) });
});

app.post('/api/admin/devices/:id/approve', perms.requirePerm('admin.devices.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const dev = await db.prepare('SELECT d.*, u.name AS user_name FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ?').get(id);
  if (!dev) return res.status(404).json({ error: 'الجهاز مش موجود.' });
  await db.prepare('UPDATE devices SET bound = 0 WHERE user_id = ? AND id <> ?').run(dev.user_id, id);
  await db.prepare("UPDATE devices SET bound = 1, status = 'approved' WHERE id = ?").run(id);
  await notify(dev.user_id, 'تم تفعيل جهازك', 'تقدر تسجّل حضورك من الجهاز ده من دلوقتي.',
    'Your device was approved', 'You can register attendance from this device now.');
  await audit.record(req, {
    action: 'device.approve', targetType: 'user', targetId: dev.user_id, targetName: dev.user_name,
    summaryAr: `وافق على جهاز جديد لـ «${dev.user_name}»: ${dev.label || 'جهاز'} وربطه بحسابه`,
    summaryEn: `Approved a new device for "${dev.user_name}": ${dev.label || 'device'} and bound it`,
    details: { device_id: dev.device_id, label: dev.label },
  });
  res.json({ ok: true });
});

app.post('/api/admin/devices/:id/reject', perms.requirePerm('admin.devices.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const dev = await db.prepare('SELECT d.*, u.name AS user_name FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ?').get(id);
  if (!dev) return res.status(404).json({ error: 'الجهاز مش موجود.' });
  await db.prepare("UPDATE devices SET status = 'rejected', bound = 0 WHERE id = ?").run(id);
  await audit.record(req, {
    action: 'device.reject', targetType: 'user', targetId: dev.user_id, targetName: dev.user_name,
    summaryAr: `رفض جهاز لـ «${dev.user_name}»: ${dev.label || 'جهاز'}`,
    summaryEn: `Rejected a device for "${dev.user_name}": ${dev.label || 'device'}`,
    details: { device_id: dev.device_id, label: dev.label },
  });
  res.json({ ok: true });
});

app.post('/api/admin/devices/:id/unbind', perms.requirePerm('admin.devices.manage'), async (req, res) => {
  const id = Number(req.params.id);
  const dev = await db.prepare('SELECT d.*, u.name AS user_name FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ?').get(id);
  if (!dev) return res.status(404).json({ error: 'الجهاز مش موجود.' });
  await db.prepare("UPDATE devices SET bound = 0, status = 'pending' WHERE id = ?").run(id);
  await audit.record(req, {
    action: 'device.unbind', targetType: 'user', targetId: dev.user_id, targetName: dev.user_name,
    summaryAr: `فك ربط جهاز «${dev.user_name}»: ${dev.label || 'جهاز'} — أول جهاز يسجّل بعد كده بيتربط`,
    summaryEn: `Unbound a device for "${dev.user_name}": ${dev.label || 'device'} — the next device to register binds`,
    details: { device_id: dev.device_id, label: dev.label },
  });
  res.json({ ok: true });
});

// ---------- مراجعة اليوم ----------
function dayItemAttendance(row) {
  const late = row.check_in_at && !isTrial(row.user_id) ? schedule.lateMinutes(row.user_id, row.check_in_at) : 0;
  const view = recordView(row);
  return {
    key: `att:${row.id}`,
    type: 'attendance',
    user_id: row.user_id,
    user_name: row.name,
    time: view ? view.check_in : null,
    check_in: view ? view.check_in : null,
    check_out: view ? view.check_out : null,
    late_minutes: late,
    status_label: !row.check_in_at ? 'absent' : (row.check_out_at ? 'present' : 'open'),
    snapshot: `${row.check_in_at || ''}|${row.check_out_at || ''}|${row.overtime_approved || 0}`,
    detail_ar: `${view && view.check_in ? `حضور ${view.check_in}` : 'بدون حضور'}${view && view.check_out ? ` · انصراف ${view.check_out}` : ''}${late ? ` · متأخر ${late} دقيقة` : ''}`,
    detail_en: `${view && view.check_in ? `in ${view.check_in}` : 'no check-in'}${view && view.check_out ? ` · out ${view.check_out}` : ''}${late ? ` · ${late} min late` : ''}`,
  };
}

async function buildDay(date) {
  const today = t.dayKey();
  const rows = await db.prepare(`SELECT a.*, u.name FROM attendance a JOIN users u ON u.id = a.user_id
    WHERE a.work_date = ? ORDER BY a.check_in_at NULLS LAST`).all(date);
  const items = rows.map(dayItemAttendance);

  const leaves = await db.prepare(`SELECT l.*, u.name FROM leave_requests l JOIN users u ON u.id = l.user_id
    WHERE l.created_at LIKE ? ORDER BY l.id`).all(`${date}%`);
  for (const l of leaves) {
    items.push({
      key: `leave:${l.id}`, type: 'leave', user_id: l.user_id, user_name: l.name,
      status_label: l.status === 'approved' ? 'present' : l.status === 'rejected' ? 'absent' : 'pending',
      snapshot: `${l.start_date}|${l.end_date}|${l.status}`,
      detail_ar: `طلب إجازة ${leaveType('ar', l.type)} من ${l.start_date} إلى ${l.end_date}`,
      detail_en: `Leave request (${leaveType('en', l.type)}) ${l.start_date} to ${l.end_date}`,
      raw_status: l.status,
    });
  }

  const corrections = await db.prepare(`SELECT c.*, u.name FROM correction_requests c JOIN users u ON u.id = c.user_id
    WHERE c.created_at LIKE ? ORDER BY c.id`).all(`${date}%`);
  for (const c of corrections) {
    items.push({
      key: `corr:${c.id}`, type: 'correction', user_id: c.user_id, user_name: c.name,
      status_label: c.status === 'approved' ? 'present' : c.status === 'rejected' ? 'absent' : 'pending',
      snapshot: `${c.work_date}|${c.check_in_time || ''}|${c.check_out_time || ''}|${c.status}`,
      detail_ar: `طلب تصحيح ${c.work_date}: ${c.check_in_time ? t.time12(c.check_in_time) : '—'} / ${c.check_out_time ? t.time12(c.check_out_time) : '—'} — ${c.reason || ''}`,
      detail_en: `Correction request ${c.work_date}: ${c.check_in_time ? t.time12(c.check_in_time) : '—'} / ${c.check_out_time ? t.time12(c.check_out_time) : '—'} — ${c.reason || ''}`,
      raw_status: c.status,
    });
  }

  // الغياب: موظف شغال، يوم عمل، ومفيش سجل ولا إجازة معتمدة (وبعد وقت التنبيه لو النهاردة)
  const cfg = await alertSettings();
  const presentIds = new Set(rows.map((r) => r.user_id));
  const staff = await db.prepare("SELECT id, name FROM users WHERE active = 1 AND role <> 'admin' AND is_test = 0").all();
  const dayDone = date < today || (date === today && t.timeHM() >= cfg.no_checkin_time);
  if (dayDone) {
    for (const u of staff) {
      if (presentIds.has(u.id)) continue;
      if (!schedule.isWorkDay(u.id, date)) continue; // يوم راحة بالنسبة للحساب ده
      const onLeave = await db.prepare(`SELECT 1 AS ok FROM leave_requests WHERE user_id = ? AND status = 'approved'
        AND start_date <= ? AND end_date >= ?`).get(u.id, date, date);
      if (onLeave) continue;
      items.push({
        key: `absent:${u.id}`, type: 'absence', user_id: u.id, user_name: u.name,
        status_label: 'absent', snapshot: date,
        detail_ar: 'مفيش حضور مسجّل اليوم ده', detail_en: 'No check-in recorded',
      });
    }
  }

  const decisions = await db.prepare('SELECT * FROM day_decisions WHERE work_date = ?').all(date);
  const byKey = new Map(decisions.map((d) => [d.item_key, d]));
  for (const item of items) {
    const d = byKey.get(item.key);
    if (!d) { item.decision = null; item.changed = false; continue; }
    item.decision = d.status;
    item.reviewed_by = d.reviewed_by_name;
    item.reviewed_at = d.reviewed_at;
    item.changed = d.snapshot !== item.snapshot; // اتغير بعد المراجعة
  }
  items.sort((a, b) => String(a.user_name).localeCompare(String(b.user_name), 'ar'));
  const pending = items.filter((i) => !i.decision || i.changed).length;
  // مين حاضر دلوقتي: مسجّل حضور ولسه ما سجّلش انصراف في نفس اليوم
  const onlineIds = date === t.dayKey()
    ? (await db.prepare('SELECT user_id FROM attendance WHERE work_date = ? AND check_in_at IS NOT NULL AND check_out_at IS NULL').all(date)).map((r) => r.user_id)
    : [];
  return { date, online_ids: onlineIds, items, counts: { total: items.length, pending, approved: items.filter((i) => i.decision === 'approved' && !i.changed).length, rejected: items.filter((i) => i.decision === 'rejected' && !i.changed).length } };
}

app.get('/api/admin/day', perms.requirePerm('admin.day.review'), async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : t.dayKey();
  res.json(await buildDay(date));
});

app.post('/api/admin/day/decide', perms.requirePerm('admin.day.review'), async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date || '')) ? String(req.body.date) : t.dayKey();
  const key = String(req.body?.key || '');
  const status = String(req.body?.status || '');
  if (!key) return res.status(400).json({ error: 'اختار البند.' });
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'الإجراء غير معروف.' });
  const day = await buildDay(date);
  const item = day.items.find((i) => i.key === key);
  if (!item) return res.status(404).json({ error: 'البند مش موجود.' });
  await db.prepare(`INSERT INTO day_decisions (work_date, item_key, status, snapshot, reviewed_by, reviewed_by_name, reviewed_at)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT (work_date, item_key) DO UPDATE SET status = excluded.status, snapshot = excluded.snapshot,
      reviewed_by = excluded.reviewed_by, reviewed_by_name = excluded.reviewed_by_name, reviewed_at = excluded.reviewed_at`)
    .run(date, key, status, item.snapshot, req.user.id, req.user.name, nowIso());
  await audit.record(req, {
    action: 'day.decide', targetType: 'user', targetId: item.user_id, targetName: item.user_name,
    summaryAr: `${status === 'approved' ? 'اعتمد' : 'رفض'} بند «${item.detail_ar}» ليوم ${date}`,
    summaryEn: `${status === 'approved' ? 'Approved' : 'Rejected'} “${item.detail_en}” for ${date}`,
    details: { date, key, type: item.type, status },
  });
  res.json(await buildDay(date));
});

app.post('/api/admin/day/approve-all', perms.requirePerm('admin.day.review'), async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date || '')) ? String(req.body.date) : t.dayKey();
  const day = await buildDay(date);
  let n = 0;
  for (const item of day.items) {
    if (item.decision === 'approved' && !item.changed) continue;
    await db.prepare(`INSERT INTO day_decisions (work_date, item_key, status, snapshot, reviewed_by, reviewed_by_name, reviewed_at)
      VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (work_date, item_key) DO UPDATE SET status = excluded.status, snapshot = excluded.snapshot,
        reviewed_by = excluded.reviewed_by, reviewed_by_name = excluded.reviewed_by_name, reviewed_at = excluded.reviewed_at`)
      .run(date, item.key, 'approved', item.snapshot, req.user.id, req.user.name, nowIso());
    n += 1;
  }
  await audit.record(req, {
    action: 'day.approve_all', targetType: 'settings', targetName: null,
    summaryAr: `اعتمد يوم ${date} بالكامل (${n} بند)`,
    summaryEn: `Approved the whole day ${date} (${n} items)`,
    details: { date, count: n },
  });
  res.json(await buildDay(date));
});

// ---------- سجل التدقيق (Audit log) ----------
app.get('/api/admin/audit', perms.requirePerm('admin.audit.view'), async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const group = String(req.query.group || 'all').trim();
  const q = String(req.query.q || '').trim().slice(0, 80);
  res.json(await audit.list({ limit, offset, group, q }));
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

bootstrap().then(() => {
app.listen(PORT, () => {
  console.log(`Workforce Attendance شغّال على http://localhost:${PORT}`);
});
}).catch((e) => { console.error('فشل تشغيل التطبيق:', e); process.exit(1); });
