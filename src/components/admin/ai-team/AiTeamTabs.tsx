"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCurrentTabInView } from "../useCurrentTabInView";

const BASE = "/admin/ai-team";

/** The AI team's own pages, in the strip under the top bar. On a phone it scrolls sideways. */
export function AiTeamTabs({ waiting, proposed, unread }: { waiting: number; proposed: number; unread: number }) {
  const path = usePathname() ?? "";
  const strip = useCurrentTabInView(path);
  const under = (href: string) => path === href || path.startsWith(`${href}/`);
  const tabs = [
    { href: BASE, label: "Overview", current: !under(`${BASE}/inbox`) && !under(`${BASE}/tasks`) && !under(`${BASE}/reports`) && !under(`${BASE}/videos`) && !under(`${BASE}/training`) && !under(`${BASE}/activity`) },
    { href: `${BASE}/inbox`, label: "Inbox", current: under(`${BASE}/inbox`), count: waiting, counted: "waiting" },
    { href: `${BASE}/tasks`, label: "Tasks", current: under(`${BASE}/tasks`) },
    { href: `${BASE}/reports`, label: "Reports", current: under(`${BASE}/reports`), count: unread, counted: "not opened yet" },
    { href: `${BASE}/videos`, label: "Videos", current: under(`${BASE}/videos`) },
    { href: `${BASE}/training`, label: "Training", current: under(`${BASE}/training`), count: proposed, counted: "proposed" },
    { href: `${BASE}/activity`, label: "Activity and cost", current: under(`${BASE}/activity`) },
  ];
  return (
    <nav ref={strip} aria-label="AI team" className="adm-subnav">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.current ? "page" : undefined}>
          {t.label}
          {!!t.count && (
            <>
              &nbsp;
              <span className="adm-tab-count" aria-label={`${t.count} ${t.counted}`}>
                {t.count}
              </span>
            </>
          )}
        </Link>
      ))}
    </nav>
  );
}
