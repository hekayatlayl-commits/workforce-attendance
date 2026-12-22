'use strict';
// مواعيد العمل: افتراضي عام + تخصيص لكل حساب على حدة.
// كل الحسابات اللي مش متخصّص لها حاجة بتاخد الافتراضي، وده اللي بيستخدمه
// حساب التأخير والانصراف المبكر والغياب في التقارير ومراجعة اليوم.
const { db } = require('./db');
const t = require('./time');

const FALLBACK = { start: process.env.WORK_START || '09:00', end: process.env.WORK_END || '17:00', days: [0, 1, 2, 3, 4] };
let defaults = { ...FALLBACK };
let byUser = new Map();

const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));

function parseDays(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const parts = String(raw).split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  return parts.length ? [...new Set(parts)].sort() : null;
}

const daysText = (days) => (days || []).slice().sort().join(',');

async function load() {
  const rows = await db.prepare("SELECT key, value FROM settings WHERE key LIKE 'schedule.%'").all();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  defaults = {
    start: isTime(map['schedule.start']) ? map['schedule.start'] : FALLBACK.start,
    end: isTime(map['schedule.end']) ? map['schedule.end'] : FALLBACK.end,
    days: parseDays(map['schedule.days']) || FALLBACK.days,
  };
  const custom = await db.prepare('SELECT * FROM user_schedules').all();
  byUser = new Map(custom.map((r) => [Number(r.user_id), {
    start: isTime(r.work_start) ? r.work_start : defaults.start,
    end: isTime(r.work_end) ? r.work_end : defaults.end,
    days: parseDays(r.work_days) || defaults.days,
    custom: true,
  }]));
}

function get(userId) {
  return byUser.get(Number(userId)) || { ...defaults, custom: false };
}

function all() {
  return { defaults: { ...defaults }, by_user: Object.fromEntries(byUser) };
}

async function set(userId, { start, end, days }, actorId) {
  if (!isTime(start) || !isTime(end)) throw new Error('الوقت لازم يكون بصيغة HH:MM.');
  const d = parseDays(Array.isArray(days) ? days.join(',') : days);
  if (!d) throw new Error('اختار يوم عمل واحد على الأقل.');
  await db.prepare(`INSERT INTO user_schedules (user_id, work_start, work_end, work_days, updated_at, updated_by)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT (user_id) DO UPDATE SET work_start = excluded.work_start, work_end = excluded.work_end,
      work_days = excluded.work_days, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(Number(userId), start, end, daysText(d), new Date().toISOString(), actorId || null);
  await load();
}

async function clear(userId) {
  await db.prepare('DELETE FROM user_schedules WHERE user_id = ?').run(Number(userId));
  await load();
}

async function setDefaults({ start, end, days }) {
  if (!isTime(start) || !isTime(end)) throw new Error('الوقت لازم يكون بصيغة HH:MM.');
  const d = parseDays(Array.isArray(days) ? days.join(',') : days);
  if (!d) throw new Error('اختار يوم عمل واحد على الأقل.');
  const put = async (key, value) => db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value`).run(key, value);
  await put('schedule.start', start);
  await put('schedule.end', end);
  await put('schedule.days', daysText(d));
  await load();
}

function isWorkDay(userId, dateKey) {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); // 0 = الأحد
  return get(userId).days.includes(dow);
}

function lateMinutes(userId, checkInIso) {
  return t.lateMinutes(checkInIso, get(userId).start);
}

// دقايق الخروج المبكر: الفرق بين وقت الانصراف المتوقع والانصراف الفعلي
function earlyLeaveMinutes(userId, checkOutIso) {
  if (!checkOutIso) return 0;
  const s = get(userId);
  const [eh, em] = s.end.split(':').map(Number);
  const p = new Date(checkOutIso);
  const local = new Date(p.toLocaleString('en-US', { timeZone: process.env.TZ || 'Africa/Cairo' }));
  const diff = (eh * 60 + em) - (local.getHours() * 60 + local.getMinutes());
  return Math.max(0, diff);
}

module.exports = { load, get, all, set, clear, setDefaults, isWorkDay, lateMinutes, earlyLeaveMinutes, daysText };
