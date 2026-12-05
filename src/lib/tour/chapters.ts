// The app tour's content. To add a feature to the tour, add a step (or a chapter)
// here: the navigation strip, the step count and the order follow from this list,
// and tests/tourChapters.test.ts fails if a sidebar page has no chapter or a step
// points at an anchor that no longer exists. Text is written here, in both
// languages, in the app's formal register.

export type TourScene = "groupRoom";

export type TourAction =
  | { kind: "click"; target?: string; only?: TourMode }
  | { kind: "type"; target: string; ar: string; en: string }
  | { kind: "selectFirst"; target: string };

/** "demo": no courses, the page shows demo data. "own": the student's own data, nothing is added. */
export type TourMode = "demo" | "own";

export interface TourContext {
  mode: TourMode;
  groups: boolean;
  notes: boolean;
  referral: boolean;
  attendanceSuspended: boolean;
  /** The Haven Scholar plans are open (or previewed) in this build. */
  scholar: boolean;
}

export interface TourCta { ar: string; en: string; href: string; when?: (ctx: TourContext) => boolean }

export interface TourStep {
  id: string;
  ar: string;
  en: string;
  /** data-tour anchor. Without one, or if it is not on the page, Havi explains in the open. */
  target?: string;
  /** Which match: the first (default) or the last (the course just added). */
  pick?: "first" | "last";
  /** How long to wait for the anchor (ms). */
  wait?: number;
  actions?: TourAction[];
  /** Run when the student moves on, so a form stays open while it is explained. */
  exit?: TourAction[];
  scene?: TourScene;
  cta?: TourCta[];
  when?: (ctx: TourContext) => boolean;
}

export interface TourChapter {
  id: string;
  ar: string;
  en: string;
  route: string;
  steps: TourStep[];
  when?: (ctx: TourContext) => boolean;
}

export const TOUR_CHAPTERS: TourChapter[] = [
  {
    id: "dashboard", ar: "الرئيسية", en: "Dashboard", route: "/dashboard/",
    steps: [
      { id: "welcome", ar: "مرحبًا، أنا Havi. سأشرح لك Haven مباشرة على صفحاتك، وكل ما يظهر أثناء الشرح يختفي عند انتهائه ولا يتغير شيء في حسابك.", en: "Hello, I am Havi. I will explain Haven right on your pages. Anything shown during the tour disappears when it ends, and nothing changes in your account." },
      { id: "overview", target: "dash-overview", ar: "هذه نظرة سريعة على فصلك: نسبة التقدم، ومعدلك، وعدد المهام القادمة.", en: "A quick look at your semester: progress, GPA and upcoming tasks." },
      { id: "gpa", target: "dash-gpa", ar: "يمكنك التبديل بين معدل الفصل والمعدل التراكمي من هنا.", en: "Switch between your semester and cumulative GPA here." },
      { id: "checkin", target: "dash-checkin", ar: "سجّل حضورك اليومي من هنا لتبني الستريك وتجمع نقاط الخبرة.", en: "Check in daily here to build your streak and earn XP." },
      { id: "friends", target: "dash-friends", ar: "يمكنك إظهار بطاقة الأصدقاء هنا من صفحة الأصدقاء، فترى ترتيبك بينهم وما تحتاجه لتجاوز أقربهم إليك.", en: "You can show the friends card here from the Friends page, to see your rank among them and what you need to pass the closest one." },
      { id: "challenges", target: "dash-challenges", ar: "وتظهر في الرئيسية تحديات اليوم: أهداف قصيرة يمنحك إنجاز كل منها نقاط خبرة.", en: "Today's challenges also appear on the dashboard: short goals that each give you XP when you complete them." },
      { id: "smart", target: "dash-smart", ar: "تنبهك الاقتراحات الذكية إلى أهم ما يخص يومك: اختبار قريب، أو واجب، أو مهام متراكمة.", en: "Smart suggestions point out what matters today: a close exam, an assignment or piled-up tasks." },
      { id: "upcoming", target: "dash-upcoming", ar: "تظهر هنا اختباراتك ومهامك القريبة مرتبة حسب أقرب موعد.", en: "Your close exams and tasks appear here, soonest first." },
      { id: "whatif", target: "dash-whatif", ar: "جرّب «ماذا لو»: غيّر درجة متوقعة وشاهد أثرها في معدلك قبل حدوثها.", en: "Try What if: change an expected grade and see its effect on your GPA first." },
    ],
  },
  {
    id: "profile", ar: "الملف الشخصي", en: "Profile", route: "/profile/",
    steps: [
      { id: "semesters", target: "profile-semesters", ar: "تنتقل من هنا بين فصولك الدراسية، ولكل فصل مقرراته ومهامه وتقدمه المحفوظ. ويمكنك تعيين فصل حالي أو بدء فصل دراسي جديد.", en: "Move between your semesters here. Each semester keeps its own courses, tasks and progress. You can set the current semester or start a new one." },
      { id: "username", target: "profile-username", ar: "اختر اسم مستخدم خاصًا بك، فبه يجدك أصدقاؤك، ويظهر بجانب تعديلاتك في المخطط المشترك.", en: "Choose your own username. Friends find you with it, and it appears beside your edits in a shared planner." },
      { id: "academic", target: "profile-academic", ar: "أدخل جامعتك وتخصصك ومستواك هنا، فعليها يُبنى نظام المعدل والتقويم الخاصان بك.", en: "Enter your university, major and level here. Your GPA system and calendar are built on them." },
      { id: "sharing", target: "friend-sharing", ar: "ومن «المشاركة مع الأصدقاء» في ملفك تحدد ما يراه أصدقاؤك: حالة تواجدك عبر Havi، ومعدلك إن أردت مشاركته. لا يرى ذلك إلا الأصدقاء الذين قبلتهم.", en: "In Sharing with friends on your profile, you choose what friends see: your presence through Havi, and your GPA if you want to share it. Only friends you accepted see it." },
      { id: "subscription", when: (c) => c.scholar, target: "profile-subscription", ar: "تظهر هنا حالة اشتراكك في Haven Scholar.", en: "Your Haven Scholar subscription status appears here." },
    ],
  },
  {
    id: "referral", ar: "الإحالة والسفير", en: "Referrals and ambassador", route: "/profile/", when: (c) => c.referral,
    steps: [
      { id: "code", target: "referral-code", ar: "هذا رمز الإحالة الخاص بك. انسخه أو شاركه مع صديق، ورابط المشاركة يضيف الرمز إلى حسابه تلقائيًا.", en: "This is your referral code. Copy or share it with a friend. The shared link adds the code to their account automatically." },
      { id: "rule", target: "referral-rule", ar: "تُحتسب الدعوة بعد أن يؤكد صديقك بريده، ويضيف مقررًا، ويفتح Haven في ثلاثة أيام مختلفة خلال أول أسبوعين.", en: "A referral counts after your friend confirms their email, adds a course and opens Haven on three different days in the first two weeks." },
      { id: "ladder", target: "referral-ladder", ar: "هذا سلم السفير: كلما زادت دعواتك المحتسبة ارتفعت درجتك وحصلت على نقاط خبرة وشارات وسمات خاصة.", en: "The ambassador ladder: the more counted referrals, the higher your rank, with XP, badges and special themes." },
      {
        id: "rewards", target: "referral-rewards", ar: "ومن هنا تُلبس Havi ما كسبته من أزياء وتختار رفاقه.", en: "Here you dress Havi in the outfits you earned and choose his companions.",
        cta: [{ ar: "انسخ رمزي وادعُ صديقًا", en: "Copy my code and invite a friend", href: "/profile/#profile-ambassador" }],
      },
    ],
  },
  {
    id: "courses", ar: "المقررات والدرجات", en: "Courses and grades", route: "/courses/",
    steps: [
      { id: "add", target: "add-course", ar: "من هنا تضيف مقرراتك.", en: "Add your courses here.", exit: [{ kind: "click" }] },
      {
        id: "form", target: "course-name",
        ar: "اكتب اسم المقرر وعدد ساعاته.", en: "Enter the course name and credit hours.",
        actions: [
          { kind: "type", target: "course-name", ar: "الأحياء", en: "Biology" },
          { kind: "type", target: "course-credits", ar: "3", en: "3" },
        ],
      },
      {
        id: "options", target: "course-options",
        ar: "إذا كانت لوائح جامعتك لا تحتسب المقرر في المعدل، مثل مقررات النجاح والرسوب، فحدد ذلك هنا.", en: "If your university's regulations do not count the course in the GPA, such as pass/fail courses, select that here.",
      },
      {
        id: "repeat", target: "course-repeat",
        ar: "وإذا كنت تعيد مقررًا درسته من قبل، فاختر «مادة معادة» وأجب عن أسئلتها، ليُحتسب معدلك التراكمي وفق نظام جامعتك، ثم احفظ.", en: "If you are repeating a course you took before, choose Repeated course and answer its questions, so your cumulative GPA follows your university's system, then save.",
        exit: [{ kind: "click", target: "course-save", only: "demo" }, { kind: "click", target: "course-cancel", only: "own" }],
      },
      { id: "add-item", target: "add-component", pick: "last", ar: "لكل مقرر عناصر درجاته: الاختبارات والواجبات والمشاريع.", en: "Each course has its graded items: exams, assignments and projects.", exit: [{ kind: "click" }] },
      {
        id: "item-form", target: "item-weight",
        ar: "حدد اسم العنصر ونوعه ووزنه من الدرجة الكلية ودرجتك فيه، فيتحدث معدلك تلقائيًا عند الحفظ.", en: "Set the item's name, type, weight and your score, and your GPA updates when you save.",
        actions: [
          { kind: "type", target: "item-name", ar: "اختبار قصير", en: "Quiz" },
          { kind: "type", target: "item-weight", ar: "10", en: "10" },
          { kind: "type", target: "item-total", ar: "10", en: "10" },
          { kind: "type", target: "item-score", ar: "9", en: "9" },
        ],
        exit: [{ kind: "click", target: "item-save", only: "demo" }, { kind: "click", target: "item-cancel", only: "own" }],
      },
      { id: "sessions", target: "sessions-box", pick: "last", ar: "وأضف هنا محاضرات المقرر الأسبوعية، فتظهر في جدولك وعند تسجيل الغياب.", en: "Add the course's weekly lectures here. They appear in your timetable and when logging absences.", actions: [{ kind: "click", target: "add-session", only: "demo" }] },
      { id: "final", target: "course-final", ar: "وعندما يكون للمقرر اختبار نهائي، يبين لك Haven في تفاصيل المقرر الدرجة التي تحتاجها فيه لتصل إلى التقدير الذي تريده.", en: "When a course has a final exam, Haven shows in the course details the score you need on it to reach the grade you want." },
    ],
  },
  {
    id: "assignments", ar: "المهام", en: "Tasks", route: "/assignments/",
    steps: [
      { id: "tasks", ar: "تجمع هذه الصفحة كل مهامك واختباراتك في مكان واحد، ويمكنك ترتيبها كما تريد وتحديد المنجز منها.", en: "This page gathers all your tasks and exams. Order them as you like and mark what is done." },
    ],
  },
  {
    id: "schedule", ar: "المخطط والجدول", en: "Planner and timetable", route: "/schedule/",
    steps: [
      { id: "planners", target: "planner-switch", ar: "تنتقل من هنا بين مخططك والمخططات التي تشاركها مع أصدقائك، ومن «مخطط مشترك جديد» تنشئ مخططًا لمجموعة أو مشروع، فارغًا أو نسخةً من مخططك أو من مخطط مشترك.", en: "Switch here between your planner and the planners you share with friends. New shared planner creates one for a group or a project, empty or as a copy of your planner or of a shared one." },
      { id: "share", target: "planner-share", ar: "في المخطط المشترك تدعو أصدقاءك أو ترسل رابطًا، وتحدد لكل عضو أن يكون محررًا أو مشاهدًا. تظهر التعديلات لدى الجميع فور حدوثها مع اسم من أجراها، ويمكنك تنزيل المخطط بصيغة PDF.", en: "In a shared planner you invite friends or send a link, and make each member an editor or a viewer. Edits reach everyone as they happen, with the name of who made them, and you can download the planner as a PDF." },
      { id: "toolbar", target: "planner-toolbar", ar: "اختر الأسبوع أو اليوم من هنا، وأضف وسمًا: اختبار، أو اختبار قصير، أو واجب، أو موعد تسليم، أو إجازة.", en: "Pick a week or day here and add a tag: exam, quiz, assignment, deadline or holiday.", actions: [{ kind: "click", target: "planner-tag", only: "demo" }] },
      { id: "note", target: "planner-time", wait: 1500, ar: "افتح أي عنصر لتعديله: غيّر لونه وحدد وقت التسليم، فيصلك تنبيه قبل الموعد.", en: "Open any item to edit it: change its color and set a due time, and you get a reminder before it.", actions: [{ kind: "click", target: "planner-note" }], exit: [{ kind: "click", target: "planner-save" }] },
      { id: "timetable", target: "tt-select", wait: 1500, ar: "وفي «الجدول الأسبوعي» تحدد وقت كل محاضرة ومبناها وقاعتها.", en: "In the weekly timetable, set each lecture's time, building and room.", actions: [{ kind: "click", target: "sched-tab-timetable" }, { kind: "selectFirst", target: "tt-select" }] },
    ],
  },
  {
    id: "attendance", ar: "الغياب", en: "Attendance", route: "/attendance/",
    steps: [
      { id: "card-log", when: (c) => c.attendanceSuspended, target: "att-card", ar: "لكل مقرر سجل غيابه: المحاضرات والساعات والتواريخ. يختلف احتساب الغياب بين الأنظمة الجامعية، لذلك يبقى السجل أمامك كاملًا.", en: "Each course has its absence log: lectures, hours and dates. University systems differ in how they count absence, so the full log stays in front of you." },
      { id: "card", when: (c) => !c.attendanceSuspended, target: "att-card", ar: "يبين كل مقرر نسبة غيابك وما تبقى لك قبل الحرمان، بلون تحذيري عند الاقتراب من الحد.", en: "Each course shows your absence rate and what remains before the limit, with a warning color as you get close." },
      { id: "log", target: "att-log", wait: 1500, ar: "افتح التفاصيل واضغط «تسجيل غياب»، ثم اختر المحاضرة واحفظ.", en: "Open the details, press Log absence, pick the lecture and save.", actions: [{ kind: "click", target: "att-expand" }] },
    ],
  },
  {
    id: "workspace", ar: "مساحة العمل", en: "Workspace", route: "/workspace/",
    steps: [
      { id: "study", target: "hub-study", ar: "مساحة العمل تجمع ما تفعله مع غيرك. من «المذاكرة» تبدأ جلسة بومودورو وحدك، أو جلسة جماعية مع أصدقائك.", en: "The workspace gathers what you do with others. From Study, start a Pomodoro session on your own or a group session with friends." },
      { id: "calendar", target: "hub-calendar", ar: "ومن «التقويم» تفتح مخططك أو مخططًا مشتركًا مع أصدقائك.", en: "From Calendar, open your planner or one you share with friends." },
      { id: "friends", target: "hub-friends", ar: "ومن «الأصدقاء» تضيف أصدقاءك وتتابع ترتيبكم في لوحة الصدارة.", en: "From Friends, add your friends and follow your ranks on the leaderboard." },
    ],
  },
  {
    id: "pomodoro", ar: "بومودورو", en: "Pomodoro", route: "/pomodoro/",
    steps: [
      { id: "focus", target: "pom-focus-course", ar: "اختر مقررًا أو مهمة لتُحسب جلسة البومودورو لها، وتظهر ورقتها بلون المقرر.", en: "Pick a course or task to count the Pomodoro session for it. Its leaf appears in the course's color." },
      { id: "start", target: "pom-start", ar: "اضغط «ابدأ الجلسة». إذا أنهيتها قبل وقتها ذبلت ورقتها، فأكملها إلى النهاية.", en: "Press Start session. If you end it early, its leaf wilts, so see it through." },
      { id: "lake", target: "pom-lake", wait: 6000, ar: "هذه بحيرتك من الأعلى: لكل مقرر لون، وكل خمس جلسات في مقرر تنبت له شجرة على الشاطئ.", en: "Your lake from above: each course has a color, and every five sessions in a course grow it a tree on the shore.", actions: [{ kind: "click", target: "pom-grove" }] },
      { id: "split", when: (c) => c.notes, target: "workspace-split", ar: "ومن هذا الزر تفتح ملاحظاتك بجانب الجلسة في شاشة مقسومة، فتذاكر وتكتب دون أن تغادر الصفحة.", en: "This button opens your notes beside the session in split screen, so you study and write without leaving the page." },
    ],
  },
  {
    id: "notes", ar: "الملاحظات", en: "Notes", route: "/notes/", when: (c) => c.notes,
    steps: [
      { id: "notes", ar: "تحفظ هنا ملاحظاتك ودفاترك وملفات المقررات، وتصلك نسختها على أجهزتك الأخرى.", en: "Keep your notes, notebooks and course files here. They follow you to your other devices." },
      { id: "folders", ar: "تُرتب الملاحظات في مجلدات، ولكل مقرر مجلده الخاص، وفيه دفاتره وملفاته ومواعيده.", en: "Notes are arranged in folders. Each course has its own folder with its notebooks, files and appointments." },
      { id: "import", ar: "استورد ملف PDF أو صورة، أو امسح مستندًا ورقيًا بالكاميرا، ثم اكتب عليه مباشرة.", en: "Import a PDF or an image, or scan a paper document with the camera, then write right on it." },
      { id: "writing", ar: "اكتب بخط يدك بالقلم أو بإصبعك، وظلل النصوص، وأضف الأشكال والصور والنصوص. يُحفظ كل شيء تلقائيًا.", en: "Write by hand with a pen or your finger, highlight text, and add shapes, images and text boxes. Everything is saved automatically." },
      { id: "highlights", ar: "تُجمع النصوص التي ظللتها في صفحة مراجعة واحدة، ويمكنك تنزيلها بصيغة PDF قبل الاختبار.", en: "The text you highlighted is gathered on one review page, which you can download as a PDF before an exam." },
      { id: "shared", ar: "ويمكنك مشاركة دفتر مع أصدقائك، فيفتح الجميع الدفتر نفسه ويرون كل تغيير فور حدوثه.", en: "You can share a notebook with friends. Everyone opens the same notebook and sees each change as it happens." },
    ],
  },
  {
    id: "groups", ar: "الجلسات الجماعية", en: "Group sessions", route: "/study/", when: (c) => c.groups,
    steps: [
      { id: "new", target: "study-new", ar: "في الجلسات الجماعية تذاكر مع أصدقائك عند بحيرة واحدة حتى لو كان كل منكم في مكان. ابدأ من هنا بإنشاء مجموعة، وتبقى فيها مع أصدقائك على الدوام، لا لجلسة واحدة فقط.", en: "In group sessions you study with friends at one lake, wherever each of you is. Start here by creating a group. It stays with your friends for good, not for one session.", exit: [{ kind: "click" }] },
      { id: "name", target: "study-create-name", ar: "سمّ مجموعتك واختر اسمك وشكل Havi الخاص بك فيها. لن يُنشأ شيء الآن، فهذا شرح فقط.", en: "Name your group and choose your name and Havi's look in it. Nothing is created now; this is only an explanation.", actions: [{ kind: "type", target: "study-create-name", ar: "مذاكرة الأحياء", en: "Biology study" }] },
      { id: "invite", scene: "groupRoom", target: "study-room-invite", ar: "هذه غرفة تجريبية لا وجود لها في حسابك. من زر الدعوة تحصل على رابط ترسله إلى صديقك، وبضغطة واحدة ينضم إليك.", en: "This is a practice room that does not exist in your account. The invite button gives you a link to send a friend, who joins with one tap." },
      { id: "open", scene: "groupRoom", target: "study-room-open", wait: 3000, ar: "عندما تريدون المذاكرة، يفتح أحدكم الجلسة ويختار عدد المقاعد.", en: "When you want to study, one of you opens the session and picks the number of desks.", exit: [{ kind: "click", target: "study-room-open" }] },
      {
        id: "round", scene: "groupRoom", target: "study-room-start", wait: 3000,
        ar: "تبدأ الجولة عندما يحضر شخصان على الأقل، فاتفقا على وقت. كل جولة تكملانها تضيف أوراقكما إلى بحيرة المجموعة.",
        en: "A round starts once at least two people are there, so agree on a time. Every round you finish adds your leaves to the group's lake.",
        cta: [{ ar: "أنشئ مجموعتك الآن", en: "Create your group now", href: "/study/" }],
      },
    ],
  },
  {
    id: "friends", ar: "الأصدقاء", en: "Friends", route: "/workspace/friends/",
    steps: [
      { id: "search", target: "friends-search", ar: "ابحث عن صديقك باسم المستخدم الكامل وأرسل له طلب صداقة. تظهر هنا أيضًا الطلبات التي تصلك لتقبلها أو ترفضها.", en: "Search for a friend by their full username and send a friend request. Requests you receive also appear here to accept or decline." },
      { id: "board", target: "friends-board", ar: "هذه لوحة الصدارة بينك وبين أصدقائك. تُرتب في آخر سبعة أيام وآخر ثلاثين يومًا بدقائق البومودورو، وفي الإجمالي تختار المعيار: الدقائق أو الستريك أو الشارات أو نقاط الخبرة. اضغط على اسم صديق لترى ملفه.", en: "This is the leaderboard between you and your friends. The last seven and thirty days rank by Pomodoro minutes, and overall lets you choose: minutes, streak, badges or XP. Tap a friend's name to see their profile." },
      { id: "participation", target: "friends-participation", ar: "ويمكنك في أي وقت إخفاء ترتيبك عن أصدقائك أو إظهاره من خيار المشاركة في لوحة الصدارة.", en: "At any time, you can hide or show your rank to your friends with the leaderboard participation option." },
      { id: "dashboard", target: "friends-dashboard", ar: "ومن هذه الصفحة تختار إظهار بطاقة الأصدقاء في الصفحة الرئيسية.", en: "And on this page you choose to show the friends card on the dashboard." },
    ],
  },
  {
    id: "plans", ar: "Haven Scholar", en: "Haven Scholar", route: "/premium/", when: (c) => c.scholar,
    steps: [
      { id: "plans", target: "plans-cards", ar: "هنا تقارن بين خطة الدراسة المجانية وHaven Scholar، وتختار مدة الاشتراك التي تناسبك.", en: "Here you compare the free study plan with Haven Scholar and choose the subscription period that suits you." },
      { id: "compare", target: "plans-compare", ar: "وافتح «مقارنة المزايا» لترى ما تتضمنه كل خطة بالتفصيل.", en: "Open Compare features to see what each plan includes in detail." },
    ],
  },
  {
    id: "settings", ar: "الإعدادات", en: "Settings", route: "/settings/",
    steps: [
      { id: "look", target: "set-theme", ar: "اختر السمة التي تناسبك، ويمكنك أيضًا تسمية Havi وتغيير لغة التطبيق من هذه الصفحة.", en: "Choose the theme you like. You can also name Havi and change the app's language on this page." },
      { id: "dates", target: "set-dates", ar: "حدد اسم الفصل وتاريخي بدايته ونهايته ونوع التقويم، فعليها تُبنى الحسابات كلها.", en: "Set the semester's name, start and end dates and calendar type. All calculations are built on them." },
      { id: "holidays", target: "set-holidays", ar: "تظهر هنا إجازات فصلك حسب تقويم جامعتك، ويمكنك إضافة إجازة أو تعديلها.", en: "Your semester's holidays appear here from your university's calendar. You can add a holiday or edit one." },
      { id: "reminders", target: "set-reminders", ar: "اختر موعد التذكيرات قبل الاختبارات والمحاضرات.", en: "Choose when reminders arrive before exams and lectures." },
      { id: "notif", target: "notif-section", ar: "فعّل الإشعارات من هنا. مهم: ثبّت التطبيق على الشاشة الرئيسية أولًا لتصلك الإشعارات.", en: "Turn on notifications here. Important: install the app on your home screen first so they can reach you." },
      { id: "data", target: "set-data", ar: "من «البيانات» تملأ Haven بمقررات نموذجية لتستكشفه، أو تعيد تعيين بياناتك مع نسخة قابلة للاستعادة مدة شهر.", en: "From Data you can fill Haven with sample courses to explore it, or reset your data with a recovery copy kept for a month." },
      { id: "contact", target: "set-contact", ar: "ولأي سؤال أو ملاحظة، تواصل معنا من هنا.", en: "For any question or comment, contact us here." },
      { id: "guide", target: "set-guide", ar: "ويمكنك العودة إلى هذا الشرح في أي وقت من «دليل الاستخدام».", en: "Come back to this tour any time from the user guide." },
    ],
  },
  {
    id: "finish", ar: "النهاية", en: "Finish", route: "/dashboard/",
    steps: [
      {
        id: "finish", ar: "انتهى الشرح، وعاد حسابك كما كان. بماذا تريد أن تبدأ؟", en: "That is the tour, and your account is as it was. What would you like to start with?",
        cta: [
          { ar: "أضف مقررك الأول", en: "Add your first course", href: "/courses/", when: (c) => c.mode === "demo" },
          { ar: "أضف صديقًا", en: "Add a friend", href: "/workspace/friends/" },
          { ar: "أنشئ مجموعة مع صديق", en: "Create a group with a friend", href: "/study/", when: (c) => c.groups },
          { ar: "ادعُ صديقًا", en: "Invite a friend", href: "/profile/#profile-ambassador", when: (c) => c.referral },
        ],
      },
    ],
  },
];

export interface FlatStep extends TourStep { chapter: string; route: string; chapterStart: number }

/** The steps this student sees, in order. */
export function flattenTour(ctx: TourContext, chapters: TourChapter[] = TOUR_CHAPTERS): FlatStep[] {
  const out: FlatStep[] = [];
  for (const chapter of chapters) {
    if (chapter.when && !chapter.when(ctx)) continue;
    const chapterStart = out.length;
    for (const step of chapter.steps) {
      if (step.when && !step.when(ctx)) continue;
      out.push({ ...step, chapter: chapter.id, route: chapter.route, chapterStart });
    }
  }
  return out;
}

export const visibleChapters = (ctx: TourContext, chapters: TourChapter[] = TOUR_CHAPTERS) =>
  chapters.filter((c) => !c.when || c.when(ctx));

/** A step's actions for this mode. */
export const stepActions = (step: TourStep, mode: TourMode, when: "actions" | "exit" = "actions"): TourAction[] =>
  (step[when] ?? []).filter((a) => a.kind !== "click" || !a.only || a.only === mode);
