'use strict';
// ترجمة رسائل السيرفر: المفتاح هو النص العربي، والقيمة هي الترجمة الإنجليزية.
const EN = {
  'لازم تغيّر كلمة المرور الأول قبل أي حاجة تانية.': 'Change your password first before doing anything else.',
  'الحساب الأساسي مينفعش يتغيّر دوره أو يتوقف أو تتغيّر كلمة مروره من هنا.': 'The primary account cannot be demoted, disabled, or have its password reset here.',
  'الحساب الأساسي مينفعش يتحذف.': 'The primary account cannot be deleted.',
  'مينفعش تسحب إدارة الصلاحيات من الحساب الأساسي.': 'You cannot remove permission management from the primary account.',
  'الجلسة منتهية، سجّل الدخول تاني.': 'Your session has expired, sign in again.',
  'اسم المستخدم أو كلمة المرور غلط.': 'Wrong username or password.',
  'اكتب اسم المستخدم وكلمة المرور.': 'Enter your username and password.',
  'محاولات كتير غلط. استنى ١٠ دقايق وجرّب تاني.': 'Too many failed attempts. Wait 10 minutes and try again.',
  'كلمة المرور الحالية غلط.': 'The current password is wrong.',
  'كلمة المرور الجديدة لازم ٨ حروف على الأقل.': 'The new password must be at least 8 characters.',
  'كلمة المرور لازم ٨ حروف على الأقل.': 'The password must be at least 8 characters.',
  'أنت مسجّل حضور النهارده بالفعل.': 'You are already checked in today.',
  'أنت مسجّل انصراف النهارده بالفعل.': 'You are already checked out today.',
  'مسجّلتش حضور النهارده، فمينفعش تسجّل انصراف.': 'You have not checked in today, so you cannot check out.',
  'لازم نعرف مكانك وقت التسجيل. فعّل اللوكيشن واسمح للمتصفح.': 'We need your location to record this. Enable location and allow it in the browser.',
  'مش مسجّل حضور النهاردة، التتبّع مش شغال.': 'You are not checked in today, tracking is off.',
  'انت مسجّل انصراف، التتبّع وقف.': 'You are checked out, tracking stopped.',
  'إحداثيات غير صحيحة.': 'Invalid coordinates.',
  'نصف القطر لازم يكون بين ٢٠ و٢٠٠٠٠ متر.': 'The radius must be between 20 and 20000 metres.',
  'اختار نوع الإجازة.': 'Choose a leave type.',
  'اختار تاريخ العمل.': 'Choose the work date.',
  'اكتب سبب الإجازة.': 'Write the reason for the leave.',
  'اكتب سبب التصحيح.': 'Write the reason for the correction.',
  'اكتب وقت الحضور أو الانصراف على الأقل.': 'Enter at least a check-in or check-out time.',
  'التواريخ مش مظبوطة.': 'The dates are not valid.',
  'تاريخ النهاية لازم يكون بعد البداية.': 'The end date must be after the start date.',
  'الوقت لازم يكون بصيغة HH:MM.': 'The time must be in HH:MM format.',
  'مينفعش تصحّح يوم لسه مجاش.': 'You cannot correct a future date.',
  'الطلب مش موجود.': 'Request not found.',
  'الطلب ده اتراجع خلاص.': 'This request has already been reviewed.',
  'السجل مش موجود.': 'Record not found.',
  'الموظف مش موجود.': 'Employee not found.',
  'الحساب مش موجود.': 'Account not found.',
  'اكتب اسم الموظف.': 'Enter the employee name.',
  'اسم المستخدم حروف إنجليزي وأرقام بس، ٣ حروف على الأقل.': 'Username must be English letters and digits, at least 3 characters.',
  'اسم المستخدم ده موجود بالفعل.': 'This username already exists.',
  'الدور غير معروف.': 'Unknown role.',
  'الإجراء غير معروف.': 'Unknown action.',
  'مينفعش تحذف حسابك إنت.': 'You cannot delete your own account.',
  'مينفعش توقف حسابك إنت.': 'You cannot disable your own account.',
  'مينفعش تغيّر لافتة دور حسابك إنت.': 'You cannot change your own role label.',
  'مينفعش تسحب من نفسك صلاحية إدارة الصلاحيات.': 'You cannot remove your own permission-management permission.',
  'الحساب ده آخر واحد عنده صلاحية إدارة الصلاحيات.': 'This is the last account with permission-management permission.',
  'لازم يفضل أدمن واحد على الأقل عنده صلاحية إدارة الصلاحيات.': 'At least one admin must keep permission-management permission.',
  'مفتاح الصلاحية غير معروف.': 'Unknown permission key.',
  'حصل خطأ في السيرفر. جرّب تاني.': 'A server error occurred. Try again.',
  'مالكش صلاحية للعملية دي. كلّم الأدمن.': 'You do not have permission for this. Ask your admin.',
  'مالكش صلاحية للعملية دي.': 'You do not have permission for this.',
  'مالكش صلاحيات إدارية.': 'You have no admin permissions.',
};

const LEAVE_TYPES = {
  ar: { annual: 'إجازة سنوية', sick: 'إجازة مرضية', unpaid: 'إجازة بدون راتب', emergency: 'إجازة طارئة' },
  en: { annual: 'Annual leave', sick: 'Sick leave', unpaid: 'Unpaid leave', emergency: 'Emergency leave' },
};

function localize(lang, text) {
  if (lang !== 'en' || typeof text !== 'string') return text;
  return EN[text] || text;
}

function leaveType(lang, type) {
  const map = LEAVE_TYPES[lang === 'en' ? 'en' : 'ar'];
  return map[type] || type;
}

module.exports = { EN, localize, leaveType, LEAVE_TYPES };
