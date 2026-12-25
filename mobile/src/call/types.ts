/** What the website says about a meeting: src/lib/meet/service.ts, the parts the app uses. */
export type Snapshot =
  | { access: "none"; signedIn: boolean }
  | {
      access: "ok";
      kind: "session" | "team";
      role: "host" | "cohost" | "participant" | "guest";
      phase: "early" | "open" | "ended" | "over" | "cancelled";
      admission: "waiting" | "admitted" | "rejected" | "removed" | "left" | null;
      startsAt: string;
      endsAt: string;
      opensAt: string;
      now: string;
      withName: string | null;
      available: boolean;
      backup: string | null;
      e2ee: boolean;
      people?: { id: string; name: string }[];
      host?: { waiting: { id: string; name: string }[] };
    };
export type Open = Extract<Snapshot, { access: "ok" }>;

export type Pass = { engine: "livekit"; identity: string; url: string; token: string; e2eeKey: string | null } | { engine: "direct" };
