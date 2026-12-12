import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Badge, Card, Notice, Page, PageHeader } from "@/components/admin/ui";
import { ConnectButton, DisconnectButton } from "@/components/admin/mail/ConnectButton";
import { AddSharedMailbox, SharedMailboxCard } from "@/components/admin/mail/SharedMailboxes";
import { StaffAddresses } from "@/components/admin/mail/StaffAddresses";
import { SignatureForm } from "@/components/admin/mail/SignatureForm";
import { getDb } from "@/db";
import { can } from "@/lib/authz";
import { requireCapability } from "@/lib/guard";
import { readSignatures, sharedMailboxOverview } from "@/lib/mail/accounts";
import { larkConfig, missingVariables, webhookConfig } from "@/lib/mail/config";
import { open } from "@/lib/mail/encryption";
import { listMailboxes } from "@/lib/mail/mailboxes";
import { NOTICE_COOKIE, type MailNotice } from "@/lib/mail/notice";
import { usageThisMonth } from "@/lib/mail/state";

export const metadata: Metadata = { title: "Mail settings", robots: { index: false, follow: false } };

const day = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });

/** The answer Lark's sign-in left for us, if there was one in the last minute. */
async function connectNotice(): Promise<MailNotice | null> {
  const cookie = (await cookies()).get(NOTICE_COOKIE)?.value;
  if (!cookie) return null;
  try {
    return JSON.parse(open(cookie, "notice") ?? "null") as MailNotice | null;
  } catch {
    return null;
  }
}

export default async function MailSettingsPage() {
  const actor = await requireCapability("mail:use", { entity: "mail_settings", action: "view", detail: "viewed mail settings" });
  const founder = can(actor, "mail:manage");
  const missing = missingVariables();
  const db = getDb();
  const [notice, { connection, mailboxes }, shared, usage] = await Promise.all([
    missing.length > 0 ? null : connectNotice(),
    listMailboxes(db, actor),
    founder ? sharedMailboxOverview(db) : null,
    founder ? usageThisMonth(db, new Date()) : null,
  ]);
  const signatures = await readSignatures(db, actor.userId, mailboxes);
  const active = connection?.status === "active";

  return (
    <Page narrow>
      <PageHeader title="Mail settings" description="Your business email is kept in Lark. These pages read and send it for you." back={{ href: "/admin/mail", label: "Mail" }} />
      {notice && (
        <div style={{ marginBottom: 20 }}>
          <Notice tone={notice.tone} live>
            {notice.message}
          </Notice>
        </div>
      )}

      <Card
        title="Your Lark account"
        subtitle={active ? "Only you can open your own mailbox here." : "Connect with your own business address. Only you will be able to open it here."}
        actions={connection ? <Badge tone={active ? "ok" : "warn"}>{active ? "Connected" : "Needs reconnecting"}</Badge> : <Badge>Not connected</Badge>}
      >
        {missing.length > 0 ? (
          <Notice tone="warn">
            <div>
              Mail isn&rsquo;t set up yet.
              {founder && (
                <>
                  {" "}
                  These settings still need adding in Vercel: <strong>{missing.join(", ")}</strong>. The steps are in <code>docs/lark-mail.md</code>.
                </>
              )}
            </div>
          </Notice>
        ) : (
          <>
            {connection && (
              <p style={{ margin: "0 0 16px", lineHeight: 1.6 }}>
                <strong>{connection.address}</strong>
                <br />
                <span style={{ color: "var(--a-muted)", fontSize: "var(--fs-sm)" }}>
                  {active ? `Connected ${day(connection.connectedAt)}` : "Lark has ended this sign-in. Reconnect to carry on; nothing has been lost."}
                </span>
              </p>
            )}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {!active && <ConnectButton label={connection ? "Reconnect Lark Mail" : "Connect Lark Mail"} />}
              {active && (
                <Link href="/admin/mail" className="pill pill-teal" style={{ padding: "11px 20px", fontSize: 14, textDecoration: "none" }}>
                  Open mail
                </Link>
              )}
              {connection && <DisconnectButton />}
            </div>
          </>
        )}
      </Card>

      {mailboxes.length > 0 && (
        <Card title="Signatures" subtitle="Added to the end of your emails. The ThriveSphere one is ready to use: just add your name, position and number.">
          <div style={{ display: "grid", gap: 28 }}>
            {mailboxes.map((m) => (
              <SignatureForm key={m.key} mailbox={m.key} label={m.shared ? `${m.name} (${m.address})` : m.address} address={m.address} saved={signatures[m.key]} />
            ))}
          </div>
        </Card>
      )}

      {shared && (
        <Card id="shared" title="Shared mailboxes" subtitle="Only the founder sees this. Ticking someone adds them to the mailbox here and in Lark. Unticking removes them from both.">
          <div style={{ display: "grid", gap: 20 }}>
            {shared.boxes.map((b) => (
              <SharedMailboxCard key={b.id} box={b} staff={shared.staff} />
            ))}
            {missing.length === 0 && (active ? <AddSharedMailbox staff={shared.staff} me={actor.userId} domain={larkConfig()?.mailDomain ?? ""} /> : <p className="adm-empty">Connect your own Lark account first, then add info@ or another shared mailbox here.</p>)}
          </div>
        </Card>
      )}

      {founder && missing.length === 0 && (
        <Card id="staff" title="Staff email addresses" subtitle="Only the founder sees this. Give a member of staff their own address. It's made in Lark, where they choose their own password.">
          <StaffAddresses domain={larkConfig()?.mailDomain ?? ""} />
        </Card>
      )}

      {usage && missing.length === 0 && (
        <Card title="Connection to Lark" subtitle="Only the founder sees this.">
          <dl className="mail-facts">
            <div>
              <dt>Requests this month</dt>
              <dd>
                {usage.calls.toLocaleString("en-GB")}
                {usage.limit > 0 ? ` of ${usage.limit.toLocaleString("en-GB")}` : ""}
              </dd>
            </div>
            <div>
              <dt>New mail</dt>
              <dd>{webhookConfig() ? "Lark tells us straight away" : "Checked every 15 minutes"}</dd>
            </div>
          </dl>
          {usage.limit > 0 && usage.calls >= usage.limit * 0.8 && (
            <div style={{ marginTop: 16 }}>
              <Notice tone="warn">Lark&rsquo;s free plan allows {usage.limit.toLocaleString("en-GB")} requests a month for the whole organisation. When they run out, mail stops working here until the 1st, but not in the Lark app.</Notice>
            </div>
          )}
        </Card>
      )}
    </Page>
  );
}
