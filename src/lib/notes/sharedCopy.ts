import { plural } from '@/lib/format';

// Copy for shared notebooks. Kept apart from copy.ts so the shared feature
// does not touch the main Notes copy file.
const en = {
  shared: 'Shared', share: 'Share', shareTitle: 'Share notebook',
  shareIntro: 'The notebook moves to Shared. Everyone you invite opens this same notebook and sees each change as it is made.',
  shareStart: 'Share this notebook', sharing: 'Preparing the shared notebook…',
  inviteTitle: 'Invite link', inviteRole: 'People who open the link can', roleEditor: 'Edit', roleViewer: 'View only', roleOwner: 'Owner',
  copyLink: 'Copy link', copied: 'Copied', fromGroups: 'From your study groups', noMates: 'No other members in your study groups yet.', addMember: 'Add',
  members: 'Members', remove: 'Remove', leave: 'Leave notebook', deleteShared: 'Delete for everyone',
  deleteConfirm: 'Delete this notebook for every member? This cannot be undone.', confirm: 'Confirm', cancel: 'Cancel',
  saveCopy: 'Save a copy in my library', copySaved: 'A copy was saved in Personal.',
  viewOnly: 'View only', failed: 'The action could not be completed. Try again.',
  emptyShared: 'Notebooks you share, or that others share with you, appear here.',
  emptySharedHint: 'Open the settings of any notebook and choose Share.',
  sharedBy: 'Shared by {name}', youOwn: 'You own it', hereNow: 'Here now', you: 'You',
  gone: 'This shared notebook is no longer available.', storageFull: 'This shared notebook has reached its storage space. New changes stay on this device.',
  joinTitle: 'Join a shared notebook', joinHint: 'You will open the same notebook as its members and see their changes as they happen.',
  joinGo: 'Join', joining: 'Joining…', joinFailed: 'This invite link is not valid or has ended.', joinSignIn: 'Sign in first, then open the link again.',
  openNotes: 'Open Notes', options: 'Notebook sharing',
  folderOptions: 'Folder sharing', folderDelete: 'Delete folder for everyone', folderLeave: 'Leave folder',
  folderDeleteConfirm: 'Delete this empty folder for all members?',
  folderNotEmpty: 'Move or delete the contents before deleting this folder.',
  emptyFolder: 'This folder is empty.', emptyFolderHint: 'Use Add to create a notebook or import a file here.',
};
export type SharedCopy = { [K in keyof typeof en]: string };
const ar: SharedCopy = {
  shared: 'مشتركة', share: 'مشاركة', shareTitle: 'مشاركة الدفتر',
  shareIntro: 'ينتقل الدفتر إلى قسم «مشتركة». يفتح كل من تدعوه هذا الدفتر نفسه، ويرى كل تغيير فور حدوثه.',
  shareStart: 'مشاركة هذا الدفتر', sharing: 'جارٍ تجهيز الدفتر المشترك…',
  inviteTitle: 'رابط الدعوة', inviteRole: 'من يفتح الرابط يمكنه', roleEditor: 'التعديل', roleViewer: 'العرض فقط', roleOwner: 'المالك',
  copyLink: 'نسخ الرابط', copied: 'نُسخ', fromGroups: 'من مجموعات الدراسة', noMates: 'لا يوجد أعضاء آخرون في مجموعات الدراسة بعد.', addMember: 'إضافة',
  members: 'الأعضاء', remove: 'إزالة', leave: 'مغادرة الدفتر', deleteShared: 'حذف الدفتر لدى الجميع',
  deleteConfirm: 'هل تريد حذف هذا الدفتر لدى جميع الأعضاء؟ لا يمكن التراجع عن ذلك.', confirm: 'تأكيد', cancel: 'إلغاء',
  saveCopy: 'حفظ نسخة في مكتبتي', copySaved: 'حُفظت نسخة في القسم الشخصي.',
  viewOnly: 'للعرض فقط', failed: 'تعذر إتمام الإجراء. حاول مرة أخرى.',
  emptyShared: 'تظهر هنا الدفاتر التي تشاركها أو يشاركها معك آخرون.',
  emptySharedHint: 'افتح إعدادات أي دفتر واختر «مشاركة».',
  sharedBy: 'شاركه {name}', youOwn: 'أنت المالك', hereNow: 'الموجودون الآن', you: 'أنت',
  gone: 'لم يعد هذا الدفتر المشترك متاحًا.', storageFull: 'بلغ هذا الدفتر المشترك سعته التخزينية. تبقى التغييرات الجديدة على هذا الجهاز.',
  joinTitle: 'الانضمام إلى دفتر مشترك', joinHint: 'ستفتح الدفتر نفسه مع أعضائه، وترى تغييراتهم فور حدوثها.',
  joinGo: 'انضمام', joining: 'جارٍ الانضمام…', joinFailed: 'رابط الدعوة غير صالح أو انتهت صلاحيته.', joinSignIn: 'سجّل الدخول أولًا، ثم افتح الرابط مرة أخرى.',
  openNotes: 'فتح Notes', options: 'مشاركة الدفتر',
  folderOptions: 'مشاركة المجلد', folderDelete: 'حذف المجلد لدى الجميع', folderLeave: 'مغادرة المجلد',
  folderDeleteConfirm: 'هل تريد حذف هذا المجلد الفارغ لدى جميع الأعضاء؟',
  folderNotEmpty: 'انقل محتويات المجلد أو احذفها قبل حذف المجلد.',
  emptyFolder: 'هذا المجلد فارغ.', emptyFolderHint: 'استخدم «إضافة» لإنشاء دفتر أو استيراد ملف هنا.',
};
export const sharedCopy = (language: 'ar' | 'en'): SharedCopy => language === 'ar' ? ar : en;
export const memberCount = (n: number, language: 'ar' | 'en') => plural(n, language === 'ar'
  ? ['عضو واحد', 'عضوان', '# أعضاء', '# عضوًا'] : ['# member', '# members']);
