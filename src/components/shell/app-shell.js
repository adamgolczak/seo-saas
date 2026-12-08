// Panel shell (direction A "Rejestr", MILESTONES E): a light 240px sidebar
// (brand, site switcher, navigation, plan usage) from 1024px up, a drawer
// below; a white top row in the content column with search and the avatar
// menu; the page on white. The shell's data streams in its own Suspense
// boundaries so the page never waits for it.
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
      <div className={withSidebar ? "lg:grid lg:grid-cols-[240px_minmax(0,1fr)]" : ""}>
        {withSidebar ? (
          // The aside fills the whole row (background and rule on long
          // pages); its content sticks to the viewport.
          <aside className="border-line bg-sidebar hidden border-r lg:block">
            <div className="sticky top-0 flex h-dvh flex-col overflow-y-auto">
              <Brand label={t("brand")} />
              <Suspense fallback={<SidebarSkeleton />}>
                <ShellSidebar />
              </Suspense>
            </div>
          </aside>
        ) : null}
        <div className="min-w-0">
          <header
            className={`bg-surface/95 border-line sticky top-0 z-30 flex h-14 items-center gap-3 border-b px-4 backdrop-blur-sm sm:px-6 ${
              withSidebar ? "lg:border-b-transparent lg:px-10" : "lg:px-10"
            }`}
          >
            {withSidebar ? null : <Brand label={t("brand")} compact />}
            <Suspense fallback={<TopBarSkeleton />}>
              <ShellTop withSidebar={withSidebar} brand={t("brand")} />
            </Suspense>
          </header>
          <main id="main" tabIndex={-1} className="min-w-0 px-4 pt-5 pb-14 sm:px-6 lg:px-10">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}

/** Product mark and name. */
export function Brand({ label, compact = false }) {
  return (
    <Link
      href="/app"
      className={`flex flex-none items-center gap-2.5 font-semibold tracking-[-0.01em] ${
        compact ? "" : "px-[1.375rem] pt-5 pb-4 text-[0.9375rem]"
      }`}
    >
      <span
        aria-hidden="true"
        className="bg-accent inline-grid size-6 place-items-center rounded-md text-[0.8125rem] font-semibold text-white"
      >
        {label.slice(0, 1)}
      </span>
      <span>{label}</span>
    </Link>
  );
}

async function monthName() {
  const format = await getFormatter();
  return format.dateTime(new Date(), { month: "long" });
}

// The month needs the clock, so read it after the request data (session).
async function ShellTop({ withSidebar, brand }) {
  const data = await getShellData();
  const monthLabel = await monthName();
  return (
    <TopBarContent data={data} monthLabel={monthLabel} withSidebar={withSidebar} brand={brand} />
  );
}

async function ShellSidebar() {
  const data = await getShellData();
  const monthLabel = await monthName();
  return <SidebarNav sites={data.sites} planName={data.planName} monthLabel={monthLabel} />;
}

function TopBarSkeleton() {
  return (
    <>
      <Skeleton className="h-8 w-56 max-sm:w-9" />
      <Skeleton className="ml-auto size-8 rounded-full" />
    </>
  );
}

function SidebarSkeleton() {
  return (
    <div className="grid gap-2 px-3 py-2" aria-hidden="true">
      <Skeleton className="mb-3 h-9 w-full" />
      {Array.from({ length: 9 }, (_, i) => (
        <Skeleton key={i} className="h-7 w-full" />
      ))}
    </div>
  );
}
