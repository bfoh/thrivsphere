import * as React from "react";
import Link from "next/link";
import { BackLink } from "@/components/admin/BackLink";
import { Notice } from "@/components/admin/ui";
import { stoppedLine, type Stopped } from "@/lib/ai-team/words";

/** The stop sign: a filled square would read as "record", so it is drawn in line like the rest. */
export function StopIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6.5" y="6.5" width="11" height="11" rx="2" />
    </svg>
  );
}

/**
 * The top of every AI team page: the title, and "Stop all" beside it at every width, so stopping
 * is always one tap away. While everything is stopped, the page says so first.
 */
export function AiTeamHead({
  title,
  description,
  back,
  stop,
  viewerId,
  canStop = false,
}: {
  title: string;
  description?: React.ReactNode;
  back?: { href: string; label: string };
  /** Left out on the Stop page, which is itself the button and the notice. */
  stop?: Stopped;
  viewerId?: string;
  canStop?: boolean;
}) {
  return (
    <>
      <header className="ait-head">
        {back && (
          <div className="adm-back">
            <BackLink href={back.href} label={back.label} />
          </div>
        )}
        <div>
          <h1 className="adm-title">{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {canStop && stop?.stopped === false && (
          <Link className="ait-stopall" href="/admin/ai-team/stop">
            <StopIcon />
            Stop all
          </Link>
        )}
      </header>
      {stop?.stopped && (
        <div style={{ marginBottom: 20 }}>
          <Notice tone="warn">
            <span>
              All AI employees are stopped. {stoppedLine(stop, viewerId, new Date())} {canStop && <Link href="/admin/ai-team/stop">See what was stopped</Link>}
            </span>
          </Notice>
        </div>
      )}
    </>
  );
}
