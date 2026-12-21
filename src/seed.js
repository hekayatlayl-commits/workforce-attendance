'use strict';
// تعبئة قاعدة البيانات ببيانات تجريبية: أدمن + موظفين + سجلات شهر ديسمبر.
const { db } = require('./db');
const { hashPassword } = require('./auth');
const t = require('./time');
const perms = require('./permissions');

const now = () => new Date().toISOString();

async function seed({ reset = false } = {}) {
  if (reset) {
    await db.exec('DELETE FROM user_permissions; DELETE FROM notifications; DELETE FROM correction_requests; DELETE FROM leave_requests; DELETE FROM location_pings; DELETE FROM attendance; DELETE FROM sessions; DELETE FROM users;');
  }
  const countRow = await db.prepare('SELECT COUNT(*) AS c FROM users').get();
  if (Number(countRow.c) > 0) return { seeded: false };

  // مفيش كلمة سر افتراضية مدمجة: الأدمن الأول بيتعمل بس لو المتغير ده متحدد.
  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD;
  if (!adminPassword || String(adminPassword).length < 8) {
    console.log('مفيش ADMIN_INITIAL_PASSWORD (أو أقصر من ٨ حروف) — مفيش أي حساب اتعمل.');
    return { seeded: false, reason: 'no-admin-password' };
  }

  const insertUser = db.prepare(`INSERT INTO users (name, username, password_hash, role, employee_code, job_title, department, email, phone, active, must_change_password, created_at)
    VALUES (@name, @username, @password_hash, @role, @employee_code, @job_title, @department, @email, @phone, 1, @must_change_password, @created_at)`);

  const admin = await insertUser.run({
    name: 'Admin', username: 'admin', password_hash: hashPassword(String(adminPassword)), role: 'admin',
    employee_code: 'ADM-001', job_title: null, department: null, email: null, phone: null,
    must_change_password: 1, created_at: now(),
  });
  await perms.grantDefaults(admin.lastInsertRowid, 'admin');

  // بيانات عرض للنسخة التجريبية بس، ومش بتتعمل غير لو SEED_DEMO_DATA=true
  if (String(process.env.SEED_DEMO_DATA).toLowerCase() !== 'true') {
    return { seeded: true, users: 1, demo: false };
  }

  const emp1 = await insertUser.run({
    name: 'محمد سيد', username: 'mohamed', password_hash: hashPassword('Emp@1234'), role: 'employee',
    employee_code: 'EMP-1024', job_title: 'مطوّر واجهات', department: 'التطوير', email: 'mohamed@example.com', phone: '01100000001',
    must_change_password: 0, created_at: now(),
  });
  const emp2 = await insertUser.run({
    name: 'سارة أحمد', username: 'sara', password_hash: hashPassword('Emp@1234'), role: 'employee',
    employee_code: 'EMP-1025', job_title: 'محاسبة', department: 'الشؤون المالية', email: 'sara@example.com', phone: '01100000002',
    must_change_password: 0, created_at: now(),
  });

  await perms.grantDefaults(emp1.lastInsertRowid, 'employee');
  await perms.grantDefaults(emp2.lastInsertRowid, 'employee');

  const insertAtt = db.prepare(`INSERT INTO attendance (user_id, work_date, check_in_at, check_in_lat, check_in_lng, check_out_at, check_out_lat, check_out_lng, overtime_approved)
    VALUES (?,?,?,?,?,?,?,?,?)`);

  const today = t.dayKey();
  const thisMonth = t.monthKey();
  const employees = [
    { id: emp1.lastInsertRowid, seed: 3, late: [7, 15] },
    { id: emp2.lastInsertRowid, seed: 11, late: [4] },
  ];

  for (const emp of employees) {
    let i = 0;
    for (const day of t.monthDays(thisMonth)) {
      if (day >= today) break;
      if (!t.isWorkDay(day)) continue;
      i += 1;
      if ((i + emp.seed) % 6 === 0) continue;
      const lateMin = emp.late.includes(i) ? emp.late[i % emp.late.length] : (i % 5 === 0 ? 6 : 0);
      const inHM = lateMin ? `09:${String(lateMin).padStart(2, '0')}` : `08:${String(45 + (i % 12)).padStart(2, '0')}`;
      const outMin = 0 + ((i + emp.seed) % 4) * 18;
      const outHM = outMin ? `17:${String(outMin).padStart(2, '0')}` : '17:00';
      await insertAtt.run(
        emp.id, day, t.localToIso(day, inHM), 31.2001, 29.9187,
        t.localToIso(day, outHM), 31.2001, 29.9187,
        (i + emp.seed) % 7 === 0 ? 1 : 0,
      );
    }
  }

  const insertLeave = db.prepare(`INSERT INTO leave_requests (user_id, type, start_date, end_date, reason, status, created_at, reviewed_by, reviewed_at, admin_note)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const d10 = `${thisMonth}-10`;
  const d11 = `${thisMonth}-11`;
  await insertLeave.run(emp1.lastInsertRowid, 'annual', d10, d11, 'ظروف عائلية', 'approved', now(), admin.lastInsertRowid, now(), 'تمت الموافقة');
  await insertLeave.run(emp1.lastInsertRowid, 'sick', t.addDays(today, 3), t.addDays(today, 4), 'نزلة برد وحرارة', 'pending', now(), null, null, null);
  await insertLeave.run(emp2.lastInsertRowid, 'annual', t.addDays(today, 8), t.addDays(today, 10), 'سفر للقاهرة', 'pending', now(), null, null, null);

  const insertCorr = db.prepare(`INSERT INTO correction_requests (user_id, work_date, check_in_time, check_out_time, reason, status, created_at)
    VALUES (?,?,?,?,?,?,?)`);
  await insertCorr.run(emp2.lastInsertRowid, t.addDays(today, -3), '09:00', '17:30', 'نسيت أسجل الانصراف', 'pending', now());

  await db.prepare('INSERT INTO notifications (user_id, title, body, created_at) VALUES (?,?,?,?)').run(
    emp1.lastInsertRowid, 'تمت الموافقة على طلب إجازتك', 'الإجازة من 10 إلى 11 من الشهر الحالي معتمدة.', now(),
  );

  return { seeded: true, users: 3, demo: true };
}

if (require.main === module) {
  const reset = process.argv.includes('--reset');
  const { init } = require('./db');
  init().then(() => seed({ reset })).then((r) => console.log(r)).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { seed };
