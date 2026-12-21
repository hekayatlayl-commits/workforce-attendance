'use strict';
// سجل التدقيق: كل تغيير إداري بيتسجل هنا ومش بيتمسح حتى لو الحساب اتحذف.
// مفيش Foreign Key على users بالقصد، عشان حذف حساب مياخدش معاه سجله.
const { db } = require('./db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS audit_log (
  id             SERIAL PRIMARY KEY,
  created_at     TEXT    NOT NULL,
  actor_id       INTEGER,
  actor_name     TEXT    NOT NULL,
  actor_username TEXT    NOT NULL,
  action         TEXT    NOT NULL,
  target_type    TEXT,
  target_id      INTEGER,
  target_name    TEXT,
  summary_ar     TEXT    NOT NULL,
  summary_en     TEXT    NOT NULL,
  details        TEXT,
  ip             TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log (action);
`;

const ROLE_AR = { admin: 'أدمن', supervisor: 'مشرف', employee: 'موظف' };
const ROLE_EN = { admin: 'Admin', supervisor: 'Supervisor', employee: 'Employee' };
const roleAr = (r) => ROLE_AR[r] || r;
const roleEn = (r) => ROLE_EN[r] || r;

async function ensure() {
  await db.exec(SCHEMA);
}

/**
 * تسجيل حدث. الفشل هنا مينفعش يوقف العملية الأصلية،
 * فبنمسك أي خطأ ونكتبه في اللوج بس.
 */
async function record(req, entry) {
  const actor = req && req.user ? req.user : null;
  try {
    await db.prepare(`INSERT INTO audit_log
      (created_at, actor_id, actor_name, actor_username, action, target_type, target_id, target_name, summary_ar, summary_en, details, ip)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      new Date().toISOString(),
      actor ? actor.id : null,
      actor ? actor.name : 'system',
      actor ? actor.username : 'system',
      entry.action,
      entry.targetType || null,
      entry.targetId == null ? null : Number(entry.targetId),
      entry.targetName || null,
      entry.summaryAr,
      entry.summaryEn,
      entry.details ? JSON.stringify(entry.details) : null,
      (req && (req.ip || '')) || null,
    );
  } catch (e) {
    console.error('audit log failed:', e.message);
  }
}

async function list({ limit = 50, offset = 0, group = '', q = '' } = {}) {
  const where = [];
  const args = [];
  if (group && group !== 'all') { where.push('action LIKE ?'); args.push(`${group}.%`); }
  if (q) {
    where.push('(summary_ar ILIKE ? OR summary_en ILIKE ? OR actor_name ILIKE ? OR target_name ILIKE ? OR actor_username ILIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = await db.prepare(`SELECT COUNT(*) AS c FROM audit_log ${clause}`).get(...args);
  const rows = await db.prepare(`SELECT * FROM audit_log ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset);
  const groups = await db.prepare(`SELECT split_part(action, '.', 1) AS grp, COUNT(*) AS c FROM audit_log GROUP BY 1 ORDER BY 1`).all();
  return {
    total: Number(totalRow.c),
    limit, offset,
    groups: groups.map((g) => ({ group: g.grp, count: Number(g.c) })),
    rows: rows.map((r) => ({
      id: r.id, at: r.created_at,
      actor: r.actor_name, actor_username: r.actor_username,
      action: r.action, target: r.target_name, target_id: r.target_id,
      summary_ar: r.summary_ar, summary_en: r.summary_en,
      details: r.details ? safeParse(r.details) : null,
    })),
  };
}

function safeParse(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}

module.exports = { ensure, record, list, roleAr, roleEn };
