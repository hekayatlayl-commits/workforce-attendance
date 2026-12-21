'use strict';
const { db } = require('./db');

/**
 * كتالوج الصلاحيات. أي ميزة جديدة تتضاف للموقع بتتسجل هنا بمفتاح،
 * وبعد كده الأدمن يقدر يفعّلها لأي موظف من غير ما نلمس الكود.
 */
const CATALOG = [
  { key: 'attendance.check_in', label: 'تسجيل الحضور', scope: 'employee', description: 'يسجّل حضوره بلوكيشن الجهاز.' },
  { key: 'attendance.check_out', label: 'تسجيل الانصراف', scope: 'employee', description: 'يسجّل انصرافه بلوكيشن الجهاز.' },
  { key: 'attendance.history_own', label: 'عرض سجله الشخصي', scope: 'employee', description: 'يشوف سجلات حضوره وملخص شهره.' },
  { key: 'leave.submit', label: 'تقديم طلب إجازة', scope: 'employee', description: 'يبعت طلب إجازة للأدمن.' },
  { key: 'correction.submit', label: 'تقديم طلب تصحيح', scope: 'employee', description: 'يطلب تصحيح سجل حضور أو انصراف.' },
  { key: 'admin.employees.manage', label: 'إدارة الموظفين', scope: 'admin', description: 'إضافة موظف، إيقافه، حذفه، وترقيته لأدمن.' },
  { key: 'admin.records.view_all', label: 'عرض سجلات الجميع', scope: 'admin', description: 'يشوف سجلات كل الموظفين.' },
  { key: 'admin.requests.review', label: 'مراجعة الطلبات', scope: 'admin', description: 'يوافق أو يرفض طلبات الإجازة والتصحيح.' },
  { key: 'admin.overtime.approve', label: 'اعتماد العمل الإضافي', scope: 'admin', description: 'يعتمد ساعات الإضافي في السجلات.' },
  { key: 'admin.permissions.manage', label: 'إدارة الصلاحيات', scope: 'admin', description: 'يمنح أو يسحب صلاحيات أي حساب.' },
  { key: 'attendance.location_track', label: 'تتبّع الموقع أثناء الحضور', scope: 'employee', description: 'يبعت موقعه للسيرفر كل شوية وهو مسجّل حضور.' },
  { key: 'admin.location.manage', label: 'إدارة نطاق العمل والموقع', scope: 'admin', description: 'يحدد مركز نطاق العمل ونصف القطر ويتابع المواقع.' },
];

const KEYS = CATALOG.map((p) => p.key);

async function ensureCatalog() {
  const stmt = db.prepare(`INSERT INTO permissions (key, label, scope, description) VALUES (?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET label = excluded.label, scope = excluded.scope, description = excluded.description`);
  for (const p of CATALOG) await stmt.run(p.key, p.label, p.scope, p.description);
}

/**
 * الصلاحيات الافتراضية لأي حساب جديد. الدور مجرد لافتة للعرض،
 * والصلاحيات نفسها بتتخزن لكل حساب لوحده والأدمن يقدر يغيّرها في أي وقت.
 */
function defaultsFor(role) {
  if (role === 'admin') return CATALOG.filter((p) => p.scope === 'admin').map((p) => p.key);
  if (role === 'supervisor') {
    return ['attendance.check_in', 'attendance.check_out', 'attendance.history_own',
      'admin.records.view_all', 'admin.requests.review'];
  }
  return CATALOG.filter((p) => p.scope === 'employee').map((p) => p.key);
}

async function listFor(userId) {
  const rows = await db.prepare('SELECT permission_key FROM user_permissions WHERE user_id = ?').all(userId);
  return rows.map((r) => r.permission_key);
}

async function has(userId, key) {
  const row = await db.prepare('SELECT 1 AS ok FROM user_permissions WHERE user_id = ? AND permission_key = ?').get(userId, key);
  return !!row;
}

async function grant(userId, key, grantedBy) {
  if (!KEYS.includes(key)) throw new Error('مفتاح الصلاحية غير معروف.');
  await db.prepare(`INSERT INTO user_permissions (user_id, permission_key, granted_by, granted_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, permission_key) DO NOTHING`).run(userId, key, grantedBy || null, new Date().toISOString());
}

async function revoke(userId, key) {
  await db.prepare('DELETE FROM user_permissions WHERE user_id = ? AND permission_key = ?').run(userId, key);
}

async function grantDefaults(userId, role) {
  for (const key of defaultsFor(role)) await grant(userId, key, null);
}

/** ميدلوير: لازم يكون داخل + معاه الصلاحية */
function requirePerm(key) {
  return async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'الجلسة منتهية، سجّل الدخول تاني.' });
      if (!(await has(req.user.id, key))) return res.status(403).json({ error: 'مالكش صلاحية للعملية دي. كلّم الأدمن.' });
      next();
    } catch (e) { next(e); }
  };
}

/** ميدلوير: لازم واحدة على الأقل من الصلاحيات دي (من غير أي دور ثابت) */
function requireAnyPerm(keys) {
  return async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'الجلسة منتهية، سجّل الدخول تاني.' });
      const checks = await Promise.all(keys.map((k) => has(req.user.id, k)));
      if (!checks.some(Boolean)) return res.status(403).json({ error: 'مالكش صلاحية للعملية دي.' });
      next();
    } catch (e) { next(e); }
  };
}

module.exports = {
  CATALOG, KEYS, ensureCatalog, defaultsFor, listFor, has,
  grant, revoke, grantDefaults, requirePerm, requireAnyPerm,
};
