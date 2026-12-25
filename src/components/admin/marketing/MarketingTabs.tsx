"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeTab, type MarketingTab } from "@/lib/marketing-tabs";
import { useCurrentTabInView } from "../useCurrentTabInView";

export function MarketingTabs({ tabs }: { tabs: MarketingTab[] }) {
  const path = usePathname() ?? "";
  const current = activeTab(path);
  const strip = useCurrentTabInView(path);
  return (
    <nav ref={strip} aria-label="Marketing" className="adm-subnav">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={current === t.href ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
