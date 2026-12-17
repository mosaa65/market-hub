import { useEffect } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, BookOpen } from "lucide-react";
import { HelpCenterArticleView } from "@/components/help-center/help-center-article";
import { getHelpArticle } from "@/lib/help-center";

export const Route = createFileRoute("/_app/help/$slug")({
  head: () => ({ meta: [{ title: "دليل الاستخدام — فورتكس ERP" }] }),
  component: HelpCenterArticleRoute,
});

function HelpCenterArticleRoute() {
  const { slug } = Route.useParams();
  const article = getHelpArticle(slug);

  useEffect(() => {
    if (article) {
      document.title = `${article.title} — مركز المساعدة | فورتكس ERP`;
    } else {
      document.title = "المقال غير موجود — مركز المساعدة | فورتكس ERP";
    }
  }, [article]);

  if (!article) {
    return (
      <div
        dir="rtl"
        className="mx-auto flex h-full min-h-0 max-w-xl flex-col items-center justify-center overflow-y-auto px-6 py-12 text-center"
      >
        <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
          <BookOpen className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-bold text-foreground">لم يتم العثور على هذا الدليل</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          قد يكون الرابط غير مكتمل أو تغيّر مسار المقال. يمكنك العودة إلى الصفحة الرئيسية لمركز
          المساعدة والبحث عن الشاشة أو العملية المطلوبة.
        </p>
        <Link
          to="/help"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
        >
          <ArrowRight className="h-4 w-4" />
          العودة إلى مركز المساعدة
        </Link>
      </div>
    );
  }

  return <HelpCenterArticleView article={article} />;
}
