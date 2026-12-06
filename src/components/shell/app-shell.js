// Panel shell (DESIGN.md Layout): 52px dark top bar, 240px sidebar from
// 1024px up (a drawer below), content on the ground colour. The shell's data
// streams in its own Suspense boundaries so the page never waits for it.
import { Suspense } from "react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { getShellData } from "@/lib/shell.js";
import { Skeleton } from "@/components/ui.js";
import { SidebarNav } from "./sidebar.js";
import { TopBarContent } from "./top-bar.js";

export async function AppShell({ withSidebar = true, children }) {
  const t = await getTranslations("Shell");
  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="bg-surface text-ink sr-only z-50 rounded-md px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        {t("skip")}
      </a>
      <header className="bg-shell sticky top-0 z-30 flex h-[52px] items-center gap-3 px-4 text-white sm:gap-5 sm:px-5">
        <Link href="/app" className="flex-none font-bold tracking-[-0.01em] max-lg:hidden">
          {t("brand")}
        </Link>
        <Suspense fallback={<TopBarSkeleton />}>
          <ShellTop withSidebar={withSidebar} />
        </Suspense>
      </header>
      <div className={withSidebar ? "lg:grid lg:grid-cols-[240px_minmax(0,1fr)]" : ""}>
        {withSidebar ? (
          <aside className="border-line bg-surface sticky top-[52px] hidden h-[calc(100dvh-52px)] overflow-y-auto border-r lg:block">
            <Suspense fallback={<SidebarSkeleton />}>
              <ShellSidebar />
            </Suspense>
          </aside>
        ) : null}
        <main id="main" tabIndex={-1} className="min-w-0 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

async function monthName() {
  const format = await getFormatter();
  return format.dateTime(new Date(), { month: "long" });
}

// The month needs the clock, so read it after the request data (session).
async function ShellTop({ withSidebar }) {
  const data = await getShellData();
  const monthLabel = await monthName();
  return <TopBarContent data={data} monthLabel={monthLabel} withSidebar={withSidebar} />;
}

async function ShellSidebar() {
  const data = await getShellData();
  const monthLabel = await monthName();
  return <SidebarNav sites={data.sites} planName={data.planName} monthLabel={monthLabel} />;
}

function TopBarSkeleton() {
  return (
    <>
      <span className="bg-shell-raised h-8 w-40 animate-pulse rounded-md" />
      <span className="bg-shell-raised ml-auto size-8 animate-pulse rounded-full" />
    </>
  );
}

function SidebarSkeleton() {
  return (
    <div className="grid gap-2 px-3 py-3.5" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  );
}
