'use strict';
// كل حسابات التاريخ والوقت بتتم في توقيت مصر (Africa/Cairo) مع مراعاة التوقيت الصيفي.
const TZ = process.env.APP_TZ || 'Africa/Cairo';

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function parts(date) {
  const p = {};
  for (const { type, value } of partsFmt.formatToParts(date)) p[type] = value;
  let hour = Number(p.hour);
  if (hour === 24) hour = 0;
  return {
    y: Number(p.year), mo: Number(p.month), d: Number(p.day),
    h: hour, mi: Number(p.minute), s: Number(p.second),
  };
}

const pad = (n) => String(n).padStart(2, '0');

/** مفتاح اليوم بصيغة YYYY-MM-DD في توقيت التطبيق */
function dayKey(date = new Date()) {
  const p = parts(date);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}

/** الوقت بصيغة HH:MM */
function timeHM(date = new Date()) {
  const p = parts(date);
  return `${pad(p.h)}:${pad(p.mi)}`;
}

function monthKey(date = new Date()) {
  const p = parts(date);
  return `${p.y}-${pad(p.mo)}`;
}

/** تحويل وقت محلي (تاريخ + HH:MM) إلى ISO بتوقيت UTC */
function localToIso(dateKey, hm) {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  const target = Date.UTC(y, mo - 1, d, h, mi, 0);
  let ts = target;
  for (let i = 0; i < 3; i += 1) {
    const p = parts(new Date(ts));
    const rendered = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
    ts += target - rendered;
  }
  return new Date(ts).toISOString();
}

/** فرق الدقايق بين وقتين ISO */
function minutesBetween(startIso, endIso) {
  return Math.max(0, Math.round((new Date(endIso) - new Date(startIso)) / 60000));
}

/** دقايق التأخير مقارنة ببداية العمل */
function lateMinutes(checkInIso, workStart) {
  const [sh, sm] = workStart.split(':').map(Number);
  const p = parts(new Date(checkInIso));
  const diff = p.h * 60 + p.mi - (sh * 60 + sm);
  return Math.max(0, diff);
}

/** ساعة ١٢ ساعة بصيغة 6:11 PM (مستخدمة في كل مكان بيتعرض فيه وقت) */
function time12(value) {
  let h = null;
  let mi = null;
  if (value instanceof Date) {
    const p = parts(value);
    h = p.h; mi = p.mi;
  } else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const p = parts(new Date(value));
    h = p.h; mi = p.mi;
  } else if (typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value)) {
    const [a, b] = value.split(':').map(Number);
    h = a; mi = b;
  }
  if (h === null || Number.isNaN(h)) return String(value == null ? '' : value);
  const suffix = h < 12 ? 'AM' : 'PM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  // بنحوط الوقت بعلامات عزل LTR عشان في واجهة عربية RTL يفضل مقروء «3:16 PM» مش «PM 3:16»
  return `\u2066${hh}:${pad(mi)} ${suffix}\u2069`;
}

/** هل التاريخ يوم عمل (الأحد - الخميس) */
function isWorkDay(dateKey) {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); // 0=الأحد
  return dow >= 0 && dow <= 4;
}

function addDays(dateKey, n) {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

function daysInMonth(month) {
  const [y, mo] = month.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** قائمة أيام الشهر */
function monthDays(month) {
  const [y, mo] = month.split('-').map(Number);
  const total = daysInMonth(month);
  const out = [];
  for (let d = 1; d <= total; d += 1) out.push(`${y}-${pad(mo)}-${pad(d)}`);
  return out;
}

module.exports = {
  TZ, dayKey, timeHM, monthKey, localToIso, minutesBetween,
  lateMinutes, isWorkDay, addDays, daysInMonth, monthDays, pad, time12,
};
