"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const BASE = "/admin/ai-team";

/** The AI team's own pages, in the strip under the top bar. On a phone it scrolls sideways. */
export function AiTeamTabs({ waiting }: { waiting: number }) {
  const path = usePathname() ?? "";
  const under = (href: string) => path === href || path.startsWith(`${href}/`);
  const tabs = [
    { href: BASE, label: "Overview", current: !under(`${BASE}/inbox`) && !under(`${BASE}/tasks`) },
    { href: `${BASE}/inbox`, label: "Inbox", current: under(`${BASE}/inbox`), count: waiting },
    { href: `${BASE}/tasks`, label: "Tasks", current: under(`${BASE}/tasks`) },
  ];
  return (
    <nav aria-label="AI team" className="adm-subnav">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.current ? "page" : undefined}>
          {t.label}
          {!!t.count && (
            <>
              &nbsp;
              <span className="adm-tab-count" aria-label={`${t.count} waiting`}>
                {t.count}
              </span>
            </>
          )}
        </Link>
      ))}
    </nav>
  );
}
