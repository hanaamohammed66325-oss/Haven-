"use client";
// LOCAL ONLY: all state is held in the demo provider, never in an account.
import { useMemo, useState } from "react";
import { Bell, Mail, PanelsTopLeft, RotateCcw } from "lucide-react";
import { DemoStoreProvider } from "@/components/DemoStore";
import { StoreContext, useStore } from "@/store";
import { I18nProvider } from "@/i18n";
import { WhatsNewModal } from "@/components/WhatsNewModal";
import { GROUP_LAUNCH_IMAGE, groupLaunchCopy, renderGroupLaunchEmail } from "../../../supabase/functions/_shared/groupLaunch";
import css from "./groupLaunchPreview.module.css";

export function GroupLaunchPreview() { return <DemoStoreProvider><Preview /></DemoStoreProvider>; }
function Preview() {
  const base = useStore();
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const [tab, setTab] = useState<"modal" | "email" | "push">("modal");
  const [replay, setReplay] = useState(0);
  const copy = groupLaunchCopy[language];
  const email = useMemo(() => renderGroupLaunchEmail(GROUP_LAUNCH_IMAGE), []);
  return <StoreContext.Provider value={{ ...base, language, accountId: "launch-preview", onboardingSeen: true, whatsNewSeen: { whatsNewSeen_v6: true }, markWhatsNewSeen: async () => true }}>
    <I18nProvider><main dir={language === "ar" ? "rtl" : "ltr"} className={css.page}>
      <header className={css.header}><div><p>Haven / {language === "ar" ? "معاينة الإطلاق" : "Launch preview"}</p><h1>{language === "ar" ? "مرحبًا بالجلسات الجماعية" : "Welcome to group sessions"}</h1><span>{language === "ar" ? "معاينة محلية ببيانات تجريبية — لم يبدأ الإرسال" : "Local preview with sample data — delivery has not started"}</span></div>
        <button type="button" onClick={() => setLanguage(v => v === "ar" ? "en" : "ar")}>{language === "ar" ? "English" : "العربية"}</button>
      </header>
      <nav className={css.tabs} aria-label={language === "ar" ? "معاينات الإطلاق" : "Launch previews"}>
        {([{ id: "modal", Icon: PanelsTopLeft, ar: "نافذة الترحيب", en: "Welcome window" }, { id: "email", Icon: Mail, ar: "البريد الإلكتروني", en: "Email" }, { id: "push", Icon: Bell, ar: "الإشعار", en: "Notification" }] as const).map(item => <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => { setTab(item.id); setReplay(v => v + 1); }}><item.Icon size={17} />{language === "ar" ? item.ar : item.en}</button>)}
      </nav>
      {tab === "modal" && <section className={css.placeholder}><p>{language === "ar" ? "النافذة نفسها التي ستظهر داخل Haven." : "The same welcome window that will appear inside Haven."}</p><button type="button" onClick={() => setReplay(v => v + 1)}><RotateCcw size={16} />{language === "ar" ? "إعادة فتح النافذة" : "Reopen welcome window"}</button><WhatsNewModal key={`${language}-${replay}`} preview /></section>}
      {tab === "email" && <section className={css.email}><div className={css.note}><strong>{language === "ar" ? "لمن غاب ١٤ يومًا فأكثر" : "For users away for at least 14 days"}</strong><span>{email.subject}</span></div><iframe title={language === "ar" ? "معاينة البريد" : "Email preview"} srcDoc={email.html} sandbox="allow-same-origin" /></section>}
      {tab === "push" && <section className={css.push}><p>{language === "ar" ? "لمن غاب من ٣ إلى ٦ أيام، ولديه إشعارات جماعية مفعّلة واشتراك صالح." : "For users away for 3–6 days, with group notifications enabled and a push subscription."}</p><article className={css.notification}><div className={css.icon}><Bell size={24} /></div><div><span>Haven</span><h2>{copy.pushTitle}</h2><p>{copy.pushBody}</p><small>{language === "ar" ? "يفتح صفحة الجلسات الجماعية" : "Opens group sessions"}</small></div></article></section>}
    </main></I18nProvider>
  </StoreContext.Provider>;
}
