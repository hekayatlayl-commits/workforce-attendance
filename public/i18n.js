'use strict';
/* i18n: التطبيق بيتكلم عربي أو إنجليزي بالكامل — مفيش خلط.
   المفتاح في القاموس هو النص العربي، والقيمة هي الترجمة الإنجليزية. */
/* قاموس الترجمة: المفتاح هو النص العربي، والقيمة هي الترجمة الإنجليزية */
const EN = {
 "كلمة المرور المؤقتة": "Temporary password",
 "لازم تغيّر كلمة المرور الأول.": "You must change your password first.",
 "الأساسي": "Primary",
 "الحساب الأساسي": "Primary account",
 "سجل التدقيق": "Audit log",
 "الكل": "All",
 "الحسابات": "Accounts",
 "إنشاء حساب": "Account created",
 "حذف حساب": "Account deleted",
 "تغيير دور": "Role changed",
 "تفعيل حساب": "Account enabled",
 "إيقاف حساب": "Account disabled",
 "تعيين كلمة مرور": "Password set",
 "تعديل بيانات": "Profile edited",
 "منح صلاحية": "Permission granted",
 "سحب صلاحية": "Permission revoked",
 "تعديل إعدادات": "Settings changed",
 "بواسطة": "by",
 "حدث": "events",
 "الأحدث": "Newer",
 "الأقدم": "Older",
 "مفيش أحداث مطابقة.": "No matching events.",
 "دوّر باسم أو بتفصيلة…": "Search by name or detail…",
 "كل تغيير إداري بيتسجل هنا تلقائيًا: مين عمله وإمتى. السجل مش بيتمسح حتى لو الحساب اتحذف.": "Every admin change is recorded here automatically: who did it and when. Entries stay even if the account is deleted.",
 "الجلسة منتهية": "Your session has expired",
 "حصل خطأ، جرّب تاني.": "Something went wrong. Try again.",
 "اليوم": "Today",
 "السجل": "History",
 "الإجازات": "Leave",
 "الإشعارات": "Notifications",
 "الملف": "Profile",
 "الإدارة": "Admin",
 "أدمن": "Admin",
 "مشرف": "Supervisor",
 "موظف": "Employee",
 "حاضر": "Present",
 "مسجّل حضور": "Checked in",
 "غايب": "Absent",
 "قيد المراجعة": "Pending",
 "معتمد": "Approved",
 "مرفوض": "Rejected",
 "متأخر": "Late",
 "غائب": "Absent",
 "في إجازة": "On leave",
 "صافي العمل": "Net work",
 "عمل إضافي معتمد": "Approved overtime",
 "جاري التحميل…": "Loading…",
 "تسجيل الحضور": "Check in",
 "تسجيل الانصراف": "Check out",
 "اللوكيشن بيتسجل مع الحضور والانصراف بس.": "Location is captured on check-in and check-out only.",
 "ملخص الشهر": "Monthly summary",
 "في إجازة معتمدة النهارده": "On approved leave today",
 "تم تسجيل الانصراف ": "Checked out at ",
 "حاضر من ": "Checked in at ",
 " · متأخر {1} دقيقة": " · {1} min late",
 "لسه مسجلتش حضور النهارده": "You have not checked in today",
 "مالكش صلاحية تسجيل حضور أو انصراف. كلّم الأدمن.": "You do not have permission to check in or out. Ask your admin.",
 "مسجّل حضور {1}": "Checked in at {1}",
 "مسجّل انصراف {1}": "Checked out at {1}",
 "المتصفح مش بيدعم تحديد الموقع.": "This browser does not support location.",
 "لازم تسمح للمتصفح بالوصول للوكيشن عشان نقدر نسجّل.": "Allow location access in your browser so we can record it.",
 "مش قادرين نحدد مكانك. جرّب تاني في مكان مفتوح.": "We could not get your location. Try again in an open area.",
 "بنجيب اللوكيشن…": "Getting your location…",
 "بنحفظ…": "Saving…",
 "تم تسجيل حضورك": "Checked in",
 "تم تسجيل انصرافك": "Checked out",
 "سجّلت متأخر {1} دقيقة": "You are {1} minutes late",
 "السجل التاريخي": "History",
 "ملخص ": "Summary ",
 "<div class=\"empty\">مفيش سجلات في الشهر ده.</div>": "<div class=\"empty\">No records this month.</div>",
 "حضور": "In",
 "انصراف": "Out",
 "صافي": "Net",
 "الحالة": "Status",
 "،": ", ",
 "ملخص {1}": "Summary {1}",
 "طلب إجازة": "Leave request",
 "نوع الإجازة": "Leave type",
 "إجازة سنوية": "Annual leave",
 "إجازة مرضية": "Sick leave",
 "إجازة بدون راتب": "Unpaid leave",
 "إجازة طارئة": "Emergency leave",
 "من تاريخ": "From date",
 "إلى تاريخ": "To date",
 "السبب": "Reason",
 "\"اكتب سبب الإجازة\"": "Write the reason for the leave",
 "إرسال الطلب": "Send request",
 "طلبات الإجازة": "Leave requests",
 "طلب تصحيح سجل": "Correction request",
 "تاريخ العمل": "Work date",
 "وقت الحضور": "Check-in time",
 "وقت الانصراف": "Check-out time",
 "\"مثال: نسيت أسجل الانصراف\"": "Example: I forgot to check out",
 "إرسال طلب التصحيح": "Send correction request",
 "طلبات التصحيح": "Correction requests",
 "من ": "From ",
 " إلى ": " to ",
 "<div class=\"empty\">مفيش طلبات إجازة لسه.</div>": "<div class=\"empty\">No leave requests yet.</div>",
 "حضور ": "In ",
 " انصراف ": " Out ",
 "<div class=\"empty\">مفيش طلبات تصحيح.</div>": "<div class=\"empty\">No correction requests.</div>",
 "تم إرسال طلب الإجازة": "Leave request sent",
 "تم إرسال طلب التصحيح": "Correction request sent",
 "<span class=\"pill\"><span class=\"dot\"></span>جديد</span>": "<span class=\"pill\"><span class=\"dot\"></span>New</span>",
 "<div class=\"empty\">مفيش إشعارات.</div>": "<div class=\"empty\">No notifications.</div>",
 "الملف الشخصي": "Profile",
 "كود الموظف": "Employee code",
 "اسم المستخدم": "Username",
 "البريد": "Email",
 "الموبايل": "Phone",
 "الدور": "Role",
 "تغيير كلمة المرور": "Change password",
 "كلمة المرور الحالية": "Current password",
 "كلمة المرور الجديدة": "New password",
 "حفظ": "Save",
 "تسجيل الخروج": "Log out",
 "تم تغيير كلمة المرور": "Password changed",
 "الموظفون": "Employees",
 "الطلبات": "Requests",
 "السجلات": "Records",
 "الموقع": "Location",
 "الصلاحيات": "Permissions",
 "<div class=\"card\"><div class=\"empty\">مالكش صلاحيات إدارية.</div></div>": "<div class=\"card\"><div class=\"empty\">You have no admin permissions.</div></div>",
 "لوحة الإدارة": "Admin panel",
 " إضافة حساب جديد": " Add new account",
 "الاسم": "Name",
 "كلمة المرور": "Password",
 "المسمى الوظيفي": "Job title",
 "القسم": "Department",
 "إنشاء الحساب": "Create account",
 "الموظفون (": "Employees (",
 "<span class=\"pill red\"><span class=\"dot\"></span>موقوف</span>": "<span class=\"pill red\"><span class=\"dot\"></span>Disabled</span>",
 "إيقاف": "Disable",
 "تفعيل": "Enable",
 "حذف": "Delete",
 "<div class=\"empty\">مفيش موظفين.</div>": "<div class=\"empty\">No employees.</div>",
 "حسابات إدارية (": "Admin accounts (",
 "تم إنشاء الحساب": "Account created",
 "تم تغيير لافتة الدور": "Role label updated",
 "كلمة مرور جديدة (٨ حروف على الأقل):": "New password (at least 8 characters):",
 "حذف الموظف نهائيًا مع كل سجلاته؟": "Delete this employee and all their records permanently?",
 "تم الحذف": "Deleted",
 "{1} · من {2} إلى {3}": "{1} · {2} to {3}",
 "تصحيح يوم {1} · حضور {2} · انصراف {3}": "Correction for {1} · in {2} · out {3}",
 "\"ملاحظة (اختياري)\" data-note=\"": "\"Note (optional)\" data-note=\"",
 "موافقة": "Approve",
 "رفض": "Reject",
 "ملاحظة: ": "Note: ",
 "طلبات إجازة (": "Leave requests (",
 " معلّق)": " pending)",
 "<div class=\"empty\">مفيش طلبات.</div>": "<div class=\"empty\">No requests.</div>",
 "طلبات تصحيح (": "Correction requests (",
 "تمت الموافقة": "Approved",
 "تم الرفض": "Rejected",
 "الموظف": "Employee",
 "الشهر": "Month",
 "إضافي": "Overtime",
 "اعتماد": "Approve",
 "<div class=\"empty\">مفيش سجلات الشهر ده.</div>": "<div class=\"empty\">No records this month.</div>",
 "      علّم ✔ عند الصلاحية اللي عايز تفعّلها للحساب. التغيير بيتحفظ فورًا وبيسري على السيرفر.\n    ": "      Tick ✔ the permission you want to enable for the account. Changes save immediately and apply on the server.\n    ",
 " · موقوف": " · Disabled",
 "صلاحيات التشغيل": "Operational permissions",
 "صلاحيات الإدارة": "Admin permissions",
 "تم تفعيل الصلاحية": "Permission granted",
 "تم سحب الصلاحية": "Permission revoked",
 "تتبّع الموقع متوقف": "Location tracking is off",
 "المتصفح رفض إذن الموقع. عشان التتبّع يشتغل: من إعدادات الموقع في المتصفح اختار «السماح بالموقع»، وبعدين اعمل تحديث للصفحة.": "The browser denied location permission. To enable tracking: allow location for this site in your browser settings, then reload the page.",
 "تتبّع الموقع بيبدأ لوحده بعد تسجيل الحضور، وبيقف مع تسجيل الانصراف.": "Location tracking starts automatically after check-in and stops at check-out.",
 "غير متصل — ": "Offline — ",
 " قراءة في الانتظار": " readings queued",
 "النت واقف أو السيرفر مش متاح. القراءات محفوظة على جهازك وهتتبعت لوحدها أول ما الاتصال يرجع.": "No connection or the server is unreachable. Readings are saved on your device and will be sent automatically when the connection is back.",
 "تتبّع الموقع شغّال": "Location tracking is on",
 "بيبعت موقعك كل ٣٠ ثانية، وكمان لما تتحرك مسافة محسوسة. التتبّع بيشتغل بس طول ما الصفحة مفتوحة وقدّامك — لو قفلت التاب أو خرجت من التطبيق أو الشاشة اتقفلت، المتصفح بيوقف الإرسال.": "Sends your location every 30 seconds, and when you move noticeably. Tracking works only while this page is open and in front of you — if you close the tab, leave the app, or lock the screen, the browser stops sending.",
 "انت خارج نطاق العمل ({1} متر)": "You are outside the work area ({1} m)",
 "المتصفح رفض إذن الموقع، التتبّع وقف": "The browser denied location permission; tracking stopped",
 "قبل {1} ثانية": "{1}s ago",
 "قبل {1} دقيقة": "{1} min ago",
 "قبل {1} ساعة": "{1}h ago",
 "<span class=\"pill amber\"><span class=\"dot\"></span>انقطع الاتصال</span>": "<span class=\"pill amber\"><span class=\"dot\"></span>Connection lost</span>",
 "<span class=\"pill grey\"><span class=\"dot\"></span>من غير نطاق</span>": "<span class=\"pill grey\"><span class=\"dot\"></span>No work area</span>",
 "<span class=\"pill amber\"><span class=\"dot\"></span>خارج النطاق</span>": "<span class=\"pill amber\"><span class=\"dot\"></span>Outside area</span>",
 "<span class=\"pill\"><span class=\"dot\"></span>داخل النطاق</span>": "<span class=\"pill\"><span class=\"dot\"></span>Inside area</span>",
 " حضور ": " Check-in ",
 "آخر موقع معروف — ": "Last known position — ",
 " · بعيد عن المركز {1} متر": " · {1} m from centre",
 " · دقة ±{1} م": " · accuracy ±{1} m",
 "{1}آخر تحديث {2}{3}{4}": "{1}Last update {2}{3}{4}",
 "مفيش قراءات موقع لسه — التتبّع بيبدأ من موبايل الموظف وهو فاتح الصفحة.": "No location readings yet — tracking starts from the employee's phone while the page is open.",
 "افتح على الخريطة": "Open on map",
 "سكة الحركة (": "Movement trail (",
 "<div class=\"empty\">محدش مسجّل حضور دلوقتي.</div>": "<div class=\"empty\">Nobody is checked in right now.</div>",
 "نطاق العمل (": "Work area (",
 "{1} متر": "{1} m",
 "مش متحدد": "Not set",
 "لمين؟": "For whom?",
 "النطاق الافتراضي لكل الموظفين": "Default area for all employees",
 " (مخصص)": " (custom)",
 "خط العرض": "Latitude",
 "خط الطول": "Longitude",
 "نصف القطر (متر)": "Radius (metres)",
 "استخدم موقعي الحالي": "Use my current location",
 "حفظ النطاق": "Save area",
 "لما الموظف يخرج بره النطاق، الأدمن بيوصله إشعار جوه التطبيق بعد فترة سماح دقيقة تقريبًا عشان قراءة GPS واحدة مش دقيقة متعملش إنذار كاذب.": "When an employee leaves the area, the admin gets an in-app notification after a grace period of about a minute, so a single noisy GPS reading does not raise a false alarm.",
 "مين حاضر دلوقتي": "Who is checked in now",
 "<div class=\"empty\">جاري التحميل…</div>": "<div class=\"empty\">Loading…</div>",
 "<div class=\"empty\">مفيش قراءات لسه.</div>": "<div class=\"empty\">No readings yet.</div>",
 "{1} م": "{1} m",
 " · خارج": " · outside",
 "خريطة": "Map",
 "تم جلب موقعك الحالي": "Your current location was captured",
 "تم حفظ النطاق": "Work area saved",
 "أهلاً يا مدير": "Welcome, admin",
 "أهلاً يا مشرف": "Welcome, supervisor",
 "أهلاً بيك": "Welcome",
 "الإعدادات": "Settings",
 "اللغة": "Language",
 "العربية": "Arabic",
 "الإنجليزية": "English",
 "الحساب": "Account",
 "نطاق العمل": "Work area",
 "إعدادات الأدمن": "Admin settings",
 "إشعارات الطلبات": "Request notifications",
 "إشعارات الخروج من النطاق": "Out-of-area notifications",
 "إشعارات انقطاع الاتصال": "Connection-lost notifications",
 "تم حفظ الإعدادات": "Settings saved",
 "تم تغيير اللغة": "Language changed",
 "المظهر": "Appearance",
 "تطبيق الحضور": "Attendance",
 "تسجيل الحضور والانصراف": "Check-in and check-out",
 "دخول": "Sign in",
 "اختر اللغة": "Choose language",
 "الاسم الكامل": "Full name",
 "إشعارات داخل التطبيق فقط": "In-app notifications only",
 "مين يوصلهم إشعار الخروج من النطاق؟": "Who gets out-of-area alerts?",
 "الأدمن بس": "Admins only",
 "الأدمن والموظف نفسه": "Admins and the employee",
 "افتح الإعدادات": "Open settings",
 "الحفظ جاري…": "Saving…",
 "مفيش صلاحية لتعديل الإعدادات.": "You do not have permission to change settings.",
 "نصف القطر الافتراضي (متر)": "Default radius (metres)",
 "حفظ إعدادات الأدمن": "Save admin settings",
 "تم الحفظ": "Saved",
 "تغيير اللغة بيغير اتجاه الصفحة كلها فورًا.": "Changing the language flips the whole page direction instantly.",
 "كل الإشعارات بتوصل جوه التطبيق بس — مفيش رسائل SMS ولا بوش خارجي.": "All notifications are in-app only — no SMS and no external push.",
 "لازم تغيّر كلمة المرور قبل ما تبدأ.": "You must change your password before you start.",
 "تسجيل الخروج من كل الأجهزة": "Sign out everywhere",
 "تم تسجيل الخروج من كل الأجهزة": "Signed out on every device",
 "كل الجلسات على كل الأجهزة هتتقفل، وهتحتاج تسجّل دخول تاني.": "All sessions on every device will be closed and you will need to sign in again.",
 "أهلاً {1}": "Hi {1}",
 "التقارير": "Reports",
 "كشف شهري": "Monthly report",
 "تصدير Excel": "Export Excel",
 "تصدير PDF": "Export PDF",
 "صافي الساعات": "Net hours",
 "تأخير (دقيقة)": "Late (min)",
 "راحة أسبوعية": "Weekend",
 "من غير انصراف": "No check-out",
 "إجمالي الشهر": "Month totals",
 "اختار الموظف": "Choose the employee",
 "ملاحظة": "Note",
 "إجمالي ساعات العمل": "Total net hours",
 "أيام الحضور": "Present days",
 "أيام الغياب": "Absent days",
 "أيام الإجازة": "Leave days",
 "أيام التأخير": "Late days",
 "مفيش بيانات للشهر ده.": "No data for this month.",
 "بيتم تجهيز الملف…": "Preparing the file…"
};

const LANG_KEY = 'wa_lang';

function browserLang() {
  const list = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || 'ar'];
  for (const l of list) {
    const v = String(l || '').toLowerCase();
    if (v.startsWith('ar')) return 'ar';
    if (v.startsWith('en')) return 'en';
  }
  return 'ar';
}

let current = (() => {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'ar' || saved === 'en') return saved;
  } catch (e) { /* ignore */ }
  return browserLang();
})();

function t(key, vars) {
  let s = current === 'en' ? (EN[key] !== undefined ? EN[key] : key) : key;
  if (vars) {
    s = String(s).replace(/\{(\d+)\}/g, (m, i) => (vars['p' + i] !== undefined && vars['p' + i] !== null ? String(vars['p' + i]) : m));
  }
  return s;
}

function locale() {
  return current === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
}

function dir() {
  return current === 'ar' ? 'rtl' : 'ltr';
}

function getLang() {
  return current;
}

function applyLang(lang) {
  current = lang === 'en' ? 'en' : 'ar';
  try { localStorage.setItem(LANG_KEY, current); } catch (e) { /* ignore */ }
  document.documentElement.lang = current;
  document.documentElement.dir = dir();
  if (document.body) document.body.dir = dir();
  const link = document.getElementById('manifestLink');
  if (link) link.href = current === 'ar' ? '/manifest.ar.webmanifest' : '/manifest.en.webmanifest';
}

function setLang(lang, opts = {}) {
  applyLang(lang);
  if (typeof opts.onChange === 'function') opts.onChange(current);
}

applyLang(current);

window.t = t;
window.I18N = { t, getLang, setLang, locale, dir, applyLang };
