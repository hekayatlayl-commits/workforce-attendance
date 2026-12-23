'use strict';
// طبقة التخزين: Postgres مستضاف (Neon) بدل ملف SQLite المحلي،
// عشان البيانات تعيش حتى لو السيرفر عمل Restart أو نشر جديد.
const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL || '';
if (!connectionString) {
  console.error('لازم تحدد DATABASE_URL (connection string بتاع Postgres) في متغيرات البيئة.');
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX || 5),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
  ssl: process.env.PGSSL === 'off' ? false : undefined,
});

pool.on('error', (err) => console.error('pg pool error:', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT    NOT NULL,
  username      TEXT    NOT NULL UNIQUE,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'employee' CHECK (role IN ('admin','supervisor','employee')),
  employee_code TEXT,
  job_title     TEXT,
  department    TEXT,
  email         TEXT,
  phone         TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance (
  id                 SERIAL PRIMARY KEY,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date          TEXT    NOT NULL,
  check_in_at        TEXT,
  check_in_lat       DOUBLE PRECISION,
  check_in_lng       DOUBLE PRECISION,
  check_in_accuracy  DOUBLE PRECISION,
  check_out_at       TEXT,
  check_out_lat      DOUBLE PRECISION,
  check_out_lng      DOUBLE PRECISION,
  check_out_accuracy DOUBLE PRECISION,
  overtime_approved  INTEGER NOT NULL DEFAULT 0,
  note               TEXT,
  UNIQUE (user_id, work_date)
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT    NOT NULL,
  start_date  TEXT    NOT NULL,
  end_date    TEXT    NOT NULL,
  reason      TEXT,
  status      TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  admin_note  TEXT,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS correction_requests (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date      TEXT    NOT NULL,
  check_in_time  TEXT,
  check_out_time TEXT,
  reason         TEXT,
  status         TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  admin_note     TEXT,
  reviewed_by    INTEGER REFERENCES users(id),
  reviewed_at    TEXT,
  created_at     TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL,
  body       TEXT,
  read_at    TEXT,
  created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS permissions (
  key         TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  scope       TEXT NOT NULL CHECK (scope IN ('employee','admin')),
  description TEXT
);

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_key TEXT    NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  granted_by     INTEGER REFERENCES users(id),
  granted_at     TEXT    NOT NULL,
  PRIMARY KEY (user_id, permission_key)
);

CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance (user_id, work_date);
CREATE INDEX IF NOT EXISTS idx_leave_user ON leave_requests (user_id, status);
CREATE INDEX IF NOT EXISTS idx_correction_user ON correction_requests (user_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_user_permissions_user ON user_permissions (user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id            SERIAL PRIMARY KEY,
  thread_user   INTEGER NOT NULL,
  from_id       INTEGER,
  from_name     TEXT NOT NULL,
  from_admin    INTEGER NOT NULL DEFAULT 0,
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  read_by_user  INTEGER NOT NULL DEFAULT 0,
  read_by_admin INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS notes (
  id         SERIAL PRIMARY KEY,
  from_id    INTEGER,
  from_name  TEXT NOT NULL,
  to_id      INTEGER,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at    TEXT
);

CREATE TABLE IF NOT EXISTS work_zones (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  lat        DOUBLE PRECISION NOT NULL,
  lng        DOUBLE PRECISION NOT NULL,
  radius_m   INTEGER NOT NULL DEFAULT 100,
  created_by INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id     TEXT    NOT NULL,
  label         TEXT,
  user_agent    TEXT,
  bound         INTEGER NOT NULL DEFAULT 0,
  status        TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  first_seen_at TEXT    NOT NULL,
  last_seen_at  TEXT    NOT NULL,
  UNIQUE (user_id, device_id)
);

CREATE TABLE IF NOT EXISTS day_decisions (
  id               SERIAL PRIMARY KEY,
  work_date        TEXT NOT NULL,
  item_key         TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('approved','rejected')),
  snapshot         TEXT,
  reviewed_by      INTEGER,
  reviewed_by_name TEXT,
  reviewed_at      TEXT NOT NULL,
  UNIQUE (work_date, item_key)
);

CREATE TABLE IF NOT EXISTS alert_log (
  id         SERIAL PRIMARY KEY,
  kind       TEXT    NOT NULL,
  user_id    INTEGER NOT NULL,
  work_date  TEXT    NOT NULL,
  created_at TEXT    NOT NULL,
  UNIQUE (kind, user_id, work_date)
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS work_areas (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lat        DOUBLE PRECISION NOT NULL,
  lng        DOUBLE PRECISION NOT NULL,
  radius_m   INTEGER NOT NULL DEFAULT 100,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS location_pings (
  id            SERIAL PRIMARY KEY,
  attendance_id INTEGER NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lat           DOUBLE PRECISION NOT NULL,
  lng           DOUBLE PRECISION NOT NULL,
  accuracy      DOUBLE PRECISION,
  distance_m    DOUBLE PRECISION,
  in_range      INTEGER,
  recorded_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_location_pings_attendance ON location_pings (attendance_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_location_pings_user ON location_pings (user_id, recorded_at);

CREATE TABLE IF NOT EXISTS user_schedules (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  work_start TEXT NOT NULL,
  work_end   TEXT NOT NULL,
  work_days  TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_test INTEGER NOT NULL DEFAULT 0;

ALTER TABLE attendance ADD COLUMN IF NOT EXISTS geofence_out_since TEXT;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS geofence_out_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS geofence_alerted_at TEXT;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS last_ping_at TEXT;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS offline_alerted_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS lang TEXT NOT NULL DEFAULT 'ar';
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_primary INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_requests INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_geofence INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_offline INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS title_en TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS body_en TEXT;
ALTER TABLE permissions ADD COLUMN IF NOT EXISTS label_en TEXT;
ALTER TABLE permissions ADD COLUMN IF NOT EXISTS description_en TEXT;
`;

const ID_TABLES = ['users', 'attendance', 'leave_requests', 'correction_requests', 'notifications', 'devices', 'work_zones', 'notes', 'chat_messages'];

/** تحويل علامات الاستفهام ? لصيغة Postgres ($1, $2 ...) */
function positional(sql) {
  let out = '';
  let n = 0;
  let inString = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") { inString = !inString; out += ch; continue; }
    if (!inString && ch === '?') { n += 1; out += `$${n}`; continue; }
    out += ch;
  }
  return { text: out, count: n };
}

/** تحويل المعاملات المسماة @name لصيغة Postgres */
function named(sql, obj) {
  const values = [];
  const text = sql.replace(/@([a-zA-Z_][a-zA-Z0-9_]*)/g, (_, name) => {
    values.push(obj[name] === undefined ? null : obj[name]);
    return `$${values.length}`;
  });
  return { text, values };
}

function prepare(sql) {
  return {
    async get(...args) {
      const { text, values } = build(sql, args);
      const res = await pool.query(text, values);
      return res.rows[0];
    },
    async all(...args) {
      const { text, values } = build(sql, args);
      const res = await pool.query(text, values);
      return res.rows;
    },
    async run(...args) {
      let { text, values } = build(sql, args);
      const insert = /^\s*insert\s+into\s+([a-z_]+)/i.exec(sql);
      const wantId = insert && ID_TABLES.includes(insert[1].toLowerCase()) && !/returning/i.test(sql);
      if (wantId) text += ' RETURNING id';
      const res = await pool.query(text, values);
      return { changes: res.rowCount, lastInsertRowid: wantId && res.rows[0] ? res.rows[0].id : undefined };
    },
  };
}

function build(sql, args) {
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && sql.includes('@')) {
    return named(sql, args[0]);
  }
  const { text, count } = positional(sql);
  const values = args.slice(0, count === 0 ? args.length : count);
  return { text, values };
}

/** تنفيذ أكتر من جملة مرة واحدة (بيستخدم لإنشاء الجداول) */
async function exec(sql) {
  await pool.query(sql);
}

/** إنشاء الجداول لو مش موجودة */
async function init() {
  await exec(SCHEMA);
}

module.exports = { db: { prepare, exec }, init, pool };
