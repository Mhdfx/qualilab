"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "@/components/ui/AppLink";
import { useRouter } from "next/navigation";
import { LogOut, Menu } from "lucide-react";
import { Sidebar } from "./Sidebar";
import type { Espace } from "@/lib/capacity";
import { EspaceFilter } from "./EspaceFilter";
import { espaceCookie, filterMenu, type MenuGroup } from "./merged-nav";
import { authClient } from "@/lib/auth-client";
import { idleTimeoutFor } from "@/lib/idle-policy";
import { PORTAL_ROLE, type Role } from "@/lib/roles";
import { IdleLogout } from "./IdleLogout";
import { useModalFocus } from "@/components/ui/modal-focus";

/** The phone menu's drawer: `aria-controls` of the button that opens it. */
const DRAWER_ID = "menu-mobile";

type DashboardShellProps = {
  children: React.ReactNode;
  userName: string;
  /**
   * The signed-in account's casquettes (lot 9): decide the « Mon compte »
   * link (none for a portal account) and the sign-out after inactivity
   * (`idleTimeoutFor`: the shortest bound wins).
   */
  roles: readonly Role[];
  roleLabel: string;
  /** The account's menu, in blocks per space (`accountMenu`, nav-for-role.ts). */
  menu: MenuGroup[];
  /**
   * Lot 9: the spaces « Tous mes espaces ▾ » offers — empty for an account
   * with one space, whose sidebar stays exactly today's.
   */
  espaces: readonly Espace[];
  /** The filter remembered in the `qlb_espace` cookie, read on the server (shell-user.ts). */
  initialEspace: Espace | null;
};

/**
 * The staff's « Mon compte » (/compte). A portal account has its own page in
 * its menu (/portail/compte) and never opens /compte, so it gets no link.
 */
const STAFF_ACCOUNT_HREF = "/compte";

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function DashboardShell({
  children,
  userName,
  roles,
  roleLabel,
  menu,
  espaces,
  initialEspace,
}: DashboardShellProps) {
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMobileOpen(false), []);
  // Lot 9: the focus goes into the drawer, Tab stays there, Échap closes it
  // and the focus comes back to « Ouvrir le menu » — the page behind the
  // veil is out of reach, the keyboard's too.
  useModalFocus(drawerRef, mobileOpen, closeMenu);

  // One filter for the desktop sidebar and the phone drawer.
  const [espace, setEspace] = useState<Espace | null>(espaces.length > 0 ? initialEspace : null);
  const navSections = useMemo(() => filterMenu(menu, espace), [menu, espace]);

  function chooseEspace(next: Espace | null) {
    setEspace(next);
    // Remembered for the next page and the next visit (display only).
    document.cookie = espaceCookie(next);
  }

  const filter =
    espaces.length > 0 ? <EspaceFilter espaces={espaces} value={espace} onChange={chooseEspace} /> : undefined;

  useEffect(() => {
    if (!mobileOpen) {
      document.body.style.overflow = "";
      return;
    }
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  async function handleLogout() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  // « Dr. Nawal Bennani » is greeted as Nawal, not as « Dr. ».
  const firstName = userName.split(/\s+/).find((word) => !/^(dr|pr|m|mr|mme|mlle|me)\.?$/i.test(word)) ?? userName;
  const initials = getInitials(userName);
  const accountHref = roles.includes(PORTAL_ROLE) ? null : STAFF_ACCOUNT_HREF;
  // Shared PCs: 30 minutes without activity close the session (not the
  // préleveur's phone in the field) — idle-policy.ts.
  const idleTimeout = idleTimeoutFor(roles);

  return (
    <div className="app-bg flex min-h-screen">
      {idleTimeout !== null && <IdleLogout timeoutMs={idleTimeout} />}
      <a
        href="#contenu"
        className="sr-only z-50 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Aller au contenu
      </a>
      <div className="hidden lg:block">
        <div className="fixed inset-y-0 left-0 z-30">
          <Sidebar sections={navSections} roleLabel={roleLabel} filter={filter} />
        </div>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={drawerRef}
            id={DRAWER_ID}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="absolute inset-y-0 left-0 z-50 w-[min(100vw-2rem,16rem)] shadow-2xl"
          >
            <Sidebar
              sections={navSections}
              roleLabel={roleLabel}
              filter={filter}
              onNavigate={closeMenu}
              onClose={closeMenu}
            />
          </div>
        </div>
      )}

      <div className="flex min-h-screen min-w-0 flex-1 flex-col lg:pl-64">
        <header className="safe-top sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white/80 px-3 py-3 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 lg:hidden"
              aria-label="Ouvrir le menu"
              aria-expanded={mobileOpen}
              aria-controls={DRAWER_ID}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <AccountLink
              href={accountHref}
              className="flex min-h-[44px] min-w-0 flex-col justify-center rounded-xl px-1 py-0.5 lg:hidden"
            >
              <p className="truncate text-xs font-semibold uppercase tracking-wide text-brand">
                {roleLabel}
              </p>
              <p className="truncate text-sm font-medium text-slate-800">{firstName}</p>
            </AccountLink>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            <AccountLink
              href={accountHref}
              className="hidden items-center gap-3 rounded-xl px-2 py-1 md:flex"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-brand to-brand-accent text-xs font-bold text-white shadow-sm">
                {initials}
              </div>
              <div className="text-right">
                <p className="text-sm font-medium text-slate-800">{userName}</p>
                <p className="text-xs text-slate-400">{accountHref ? "Mon compte" : "Qualilab International"}</p>
              </div>
            </AccountLink>
            <button
              onClick={handleLogout}
              aria-label="Déconnexion"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm transition hover:border-slate-300 hover:bg-slate-50 sm:px-4"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Déconnexion</span>
            </button>
          </div>
        </header>

        <main id="contenu" className="safe-bottom flex-1 p-3 sm:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * The name block of the header: a link to « Mon compte » for the staff, a
 * plain block for a portal account (`href` null).
 */
function AccountLink({
  href,
  className,
  children,
}: {
  href: string | null;
  className: string;
  children: React.ReactNode;
}) {
  if (!href) return <div className={className}>{children}</div>;
  return (
    <Link
      href={href}
      title="Mon compte"
      className={`${className} transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40`}
    >
      <span className="sr-only">Mon compte : </span>
      {children}
    </Link>
  );
}
