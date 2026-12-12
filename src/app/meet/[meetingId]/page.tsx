import type { Metadata, Viewport } from "next";
import { MeetApp } from "@/components/meet/MeetApp";
import type { Practitioner } from "@/components/meet/Prejoin";
import { CrisisBar } from "@/components/CrisisBar";
import { Logo } from "@/components/icons";
import { teamPortraits } from "@/data/photos";
import { team } from "@/data/site";
import { worksheetLibrary } from "@/lib/forms/registry";
import { currentCaller, meetService } from "@/lib/meet/server";
import type { Snapshot } from "@/lib/meet/service";
import "../meet.css";

/** Nothing about the session belongs in a tab, a history list or a shared screenshot of one. */
export const metadata: Metadata = { title: { absolute: "ThrivMeet" }, description: "A private ThriveSphere meeting.", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const viewport: Viewport = { themeColor: "#1f3a5f", viewportFit: "cover", interactiveWidget: "resizes-content" };

/** What the public site already says about a practitioner, for the client about to meet them. */
function publicProfile(name: string | null): Practitioner {
  if (!name) return null;
  const same = (a: string) => a.toLowerCase().startsWith(name.toLowerCase()) || name.toLowerCase().startsWith(a.toLowerCase());
  const found = team.filter((m) => same(m.name));
  const m = found.length === 1 ? found[0] : null;
  return { name: m?.name ?? name, title: m?.role ?? "ThriveSphere practitioner", photo: m ? (teamPortraits[m.slug] ?? null) : null };
}

export default async function MeetPage({ params }: PageProps<"/meet/[meetingId]">) {
  const { meetingId } = await params;
  const snapshot: Snapshot = await meetService().snapshot(meetingId, await currentCaller(meetingId));
  const ok = snapshot.access === "ok" ? snapshot : null;
  const host = ok?.role === "host" && ok.kind === "session";
  return (
    <div className="tm">
      <CrisisBar />
      <header className="tm-brand"><Logo height={40} priority /><span>ThrivMeet</span></header>
      <MeetApp
        id={meetingId}
        initial={snapshot}
        practitioner={ok?.role === "participant" && ok.kind === "session" ? publicProfile(ok.withName) : null}
        sheets={host ? worksheetLibrary().map((w) => ({ key: w.key, title: w.template.title })) : []}
        signInUrl={`/sign-in?redirect_url=${encodeURIComponent(`/meet/${meetingId}`)}`}
      />
    </div>
  );
}
