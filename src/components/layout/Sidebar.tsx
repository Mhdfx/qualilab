"use client";

import Link from "@/components/ui/AppLink";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import type { NavSection } from "./nav-types";
import { activeHref } from "./nav-active";

type SidebarProps = {
  sections: NavSection[];
  roleLabel: string;
  /**
   * Lot 9: « Tous mes espaces ▾ » (EspaceFilter) at the top of a merged
   * menu; absent for an account with one space — its sidebar is today's.
   */
  filter?: React.ReactNode;
  onNavigate?: () => void;
  onClose?: () => void;
};

export function Sidebar({ sections, roleLabel, filter, onNavigate, onClose }: SidebarProps) {
  const pathname = usePathname();
  // Longest matching route prefix: on /reception/abc the administrator sees
  // « Réception » lit in the administration menu, not a swapped sidebar.
  const active = activeHref(pathname, sections);

  return (
    <aside className="flex h-full w-full flex-col bg-gradient-to-b from-[#1a3a5c] to-[#0f2844] lg:w-64">
      <div className="relative flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-4 lg:px-5">
        <div className="min-w-0 flex-1">
          <BrandLogo variant="sidebar" />
          {/* Lot 9: « 3 espaces : Réception · Paramètres · … » may be long — two lines at most, the whole list on hover. */}
          <p className="mt-2 line-clamp-2 text-xs font-medium text-white/60" title={filter ? roleLabel : undefined}>
            {roleLabel}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white/70 transition hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 lg:hidden"
            aria-label="Fermer le menu"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav className="nav-scroll flex-1 overflow-y-auto px-3 py-3">
        {filter}
        {sections.map((section, idx) => (
          <div key={section.title ?? idx} className={idx > 0 ? "mt-5" : ""}>
            {section.title && (
              <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-widest text-white/60">
                {section.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;

                if (item.disabled || !item.href) {
                  return (
                    <li key={item.label}>
                      <span className="flex min-h-[44px] cursor-not-allowed items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-white/30 lg:min-h-[38px] lg:py-2">
                        <Icon className="h-4 w-4 shrink-0 opacity-50" />
                        <span className="flex-1">{item.label}</span>
                        {item.badge && (
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/40">
                            {item.badge}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                }

                const isActive = item.href === active;
                const className = `flex min-h-[44px] items-center gap-3 rounded-xl py-2.5 text-sm font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 lg:min-h-[38px] lg:py-2 ${
                  isActive
                    ? "border-l-[3px] border-white bg-white/12 pl-[9px] pr-3 text-white shadow-sm"
                    : "border-l-[3px] border-transparent px-3 text-white/65 hover:bg-white/8 hover:text-white"
                }`;
                const content = (
                  <>
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="flex-1">{item.label}</span>
                  </>
                );

                // API links are documents (PDF): a plain anchor in a new tab,
                // so the work screen stays and nothing is prefetched (a
                // prefetch would render a Chromium page for nothing).
                if (item.href.startsWith("/api/")) {
                  return (
                    <li key={item.label}>
                      <a href={item.href} target="_blank" rel="noopener" onClick={onNavigate} className={className}>
                        {content}
                      </a>
                    </li>
                  );
                }

                return (
                  <li key={item.label}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={isActive ? "page" : undefined}
                      className={className}
                    >
                      {content}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="safe-bottom shrink-0 border-t border-white/10 px-4 py-3 lg:px-5">
        <p className="text-xs font-medium leading-relaxed text-white/50">
          Qualilab International
        </p>
        <p className="mt-0.5 text-[11px] text-white/60">Version démo — LIMS</p>
      </div>
    </aside>
  );
}
