'use strict';
const { db } = require('./db');

/**
 * كتالوج الصلاحيات. أي ميزة جديدة تتضاف للموقع بتتسجل هنا بمفتاح،
 * وبعد كده الأدمن يقدر يفعّلها لأي موظف من غير ما نلمس الكود.
 */
const CATALOG = [
  { key: 'attendance.check_in', label: 'تسجيل الحضور', label_en: 'Check in', scope: 'employee', description: 'يسجّل حضوره بلوكيشن الجهاز.', description_en: 'Records check-in with the device location.' },
  { key: 'attendance.check_out', label: 'تسجيل الانصراف', label_en: 'Check out', scope: 'employee', description: 'يسجّل انصرافه بلوكيشن الجهاز.', description_en: 'Records check-out with the device location.' },
  { key: 'attendance.history_own', label: 'عرض سجله الشخصي', label_en: 'View own history', scope: 'employee', description: 'يشوف سجلات حضوره وملخص شهره.', description_en: 'Sees their own records and monthly summary.' },
  { key: 'leave.submit', label: 'تقديم طلب إجازة', label_en: 'Submit leave request', scope: 'employee', description: 'يبعت طلب إجازة للأدمن.', description_en: 'Sends a leave request to the admin.' },
  { key: 'correction.submit', label: 'تقديم طلب تصحيح', label_en: 'Submit correction request', scope: 'employee', description: 'يطلب تصحيح سجل حضور أو انصراف.', description_en: 'Requests a correction to a check-in or check-out.' },
  { key: 'admin.employees.manage', label: 'إدارة الموظفين', label_en: 'Manage employees', scope: 'admin', description: 'إضافة موظف، إيقافه، حذفه، وترقيته لأدمن.', description_en: 'Add, disable, delete employees and change role labels.' },
  { key: 'admin.records.view_all', label: 'عرض سجلات الجميع', label_en: 'View all records', scope: 'admin', description: 'يشوف سجلات كل الموظفين.', description_en: 'Sees every employee’s records.' },
  { key: 'admin.requests.review', label: 'مراجعة الطلبات', label_en: 'Review requests', scope: 'admin', description: 'يوافق أو يرفض طلبات الإجازة والتصحيح.', description_en: 'Approves or rejects leave and correction requests.' },
  { key: 'admin.overtime.approve', label: 'اعتماد العمل الإضافي', label_en: 'Approve overtime', scope: 'admin', description: 'يعتمد ساعات الإضافي في السجلات.', description_en: 'Approves overtime hours in the records.' },
  { key: 'admin.permissions.manage', label: 'إدارة الصلاحيات', label_en: 'Manage permissions', scope: 'admin', description: 'يمنح أو يسحب صلاحيات أي حساب.', description_en: 'Grants or revokes permissions for any account.' },
  { key: 'attendance.location_track', label: 'تتبّع الموقع أثناء الحضور', label_en: 'Location tracking while checked in', scope: 'employee', description: 'يبعت موقعه للسيرفر كل شوية وهو مسجّل حضور.', description_en: 'Sends the device location while checked in.' },
  { key: 'admin.reports.view', label: 'عرض التقارير الشهرية', label_en: 'View monthly reports', scope: 'admin', description: 'يشوف كشوف الحضور الشهرية ويصدّرها Excel وPDF.', description_en: 'Views monthly attendance reports and exports them to Excel and PDF.' },
  { key: 'admin.audit.view', label: 'عرض سجل التدقيق', label_en: 'View audit log', scope: 'admin', description: 'يشوف سجل كل التغييرات الإدارية.', description_en: 'Views the log of every admin change.' },
  { key: 'admin.settings.manage', label: 'إدارة إعدادات الحضور', label_en: 'Manage attendance settings', scope: 'admin', description: 'يحدد مواعيد العمل وسماحية التأخير وقواعد الخصم والتنبيهات.', description_en: 'Sets work times, lateness grace, deduction rules and alerts.' },
  { key: 'attendance.anywhere', label: 'وضع التجربة: تسجيل من أي مكان + متابعة اللوكيشن', label_en: 'Trial mode: punch from anywhere + follow the location', scope: 'employee', trial: true, description: 'يتخطى فحص نطاق العمل ويتابع اللوكيشن حتى بره الشغل. للتفعيل المؤقت وقت التجربة بس، وكل تفعيل أو إلغاء بيتسجل في سجل التدقيق.', description_en: 'Skips the work-area check and keeps tracking the location outside it. Meant to be temporary for a trial; every on/off is written to the audit log.' },
  { key: 'chat.send', label: 'المحادثة مع الإدارة', label_en: 'Chat with HR', scope: 'employee', description: 'يبعت رسائل للإدارة من جوه التطبيق.', description_en: 'Sends messages to HR from inside the app.' },
  { key: 'admin.chat.manage', label: 'إدارة المحادثات', label_en: 'Manage conversations', scope: 'admin', description: 'يشوف كل محادثات الموظفين ويرد عليها.', description_en: 'Sees every employee conversation and replies.' },
  { key: 'admin.devices.manage', label: 'إدارة أجهزة الحسابات', label_en: 'Manage account devices', scope: 'admin', description: 'يشوف أجهزة كل حساب، يوافق على جهاز جديد، أو يفك ربط جهاز.', description_en: 'Sees every account’s devices, approves a new device, or unbinds one.' },
  { key: 'admin.day.review', label: 'مراجعة اليوم', label_en: 'Review the day', scope: 'admin', description: 'يشوف كل حركات اليوم لكل الموظفين ويعتمد أو يرفض كل بند.', description_en: 'Sees everyone’s activity for a day and approves or rejects each item.' },
  { key: 'admin.branches.manage', label: 'إدارة الفروع', label_en: 'Manage branches', scope: 'admin', description: 'يضيف الفروع ويحدد مواقعها وأكواد QR.', description_en: 'Adds branches with their locations and QR codes.' },
  { key: 'admin.location.manage', label: 'إدارة نطاق العمل والموقع', label_en: 'Manage work area and location', scope: 'admin', description: 'يحدد مركز نطاق العمل ونصف القطر ويتابع المواقع.', description_en: 'Sets the work-area centre and radius, and follows locations.' },
];

const KEYS = CATALOG.map((p) => p.key);

async function ensureCatalog() {
  const stmt = db.prepare(`INSERT INTO permissions (key, label, label_en, scope, description, description_en) VALUES (?,?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET label = excluded.label, label_en = excluded.label_en, scope = excluded.scope,
      description = excluded.description, description_en = excluded.description_en`);
  for (const p of CATALOG) await stmt.run(p.key, p.label, p.label_en, p.scope, p.description, p.description_en);
}

/**
 * الصلاحيات الافتراضية لأي حساب جديد. الدور مجرد لافتة للعرض،
 * والصلاحيات نفسها بتتخزن لكل حساب لوحده والأدمن يقدر يغيّرها في أي وقت.
 */
function defaultsFor(role) {
  if (role === 'admin') return CATALOG.filter((p) => p.scope === 'admin' && !p.trial).map((p) => p.key);
  if (role === 'supervisor') {
    return ['attendance.check_in', 'attendance.check_out', 'attendance.history_own',
      'admin.records.view_all', 'admin.requests.review'];
  }
  return CATALOG.filter((p) => p.scope === 'employee' && !p.trial).map((p) => p.key);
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
