import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { MailApp } from "@/components/admin/mail/MailApp";
import { NavIcon } from "@/components/admin/NavIcon";
import { Page, PageHeader } from "@/components/admin/ui";
import { getDb } from "@/db";
import { PANES_COOKIE, readPanes } from "@/lib/admin-panes";
import { requireCapability } from "@/lib/guard";
import { assistantOn } from "@/lib/mail/assistant/server";
import { readSignatures, signatureHtml } from "@/lib/mail/accounts";
import { missingVariables } from "@/lib/mail/config";
import { listMailboxes } from "@/lib/mail/mailboxes";
import { readStates } from "@/lib/mail/state";

export const metadata: Metadata = { title: "Mail", robots: { index: false, follow: false } };

export default async function MailPage() {
  const actor = await requireCapability("mail:use", { entity: "mail", action: "view", detail: "opened mail" });
  const db = getDb();
  const ready = missingVariables().length === 0;
  const { connection, mailboxes } = await listMailboxes(db, actor);

  if (!ready || connection?.status !== "active") {
    const [title, text, action] = !ready
      ? ["Mail isn't set up yet", "Once it has been connected to Lark, your business email will open here.", "Mail settings"]
      : connection
        ? ["Please reconnect your email", "Lark has ended your sign-in. Reconnect to carry on; nothing has been lost.", "Reconnect in Mail settings"]
        : ["Connect your email", "Sign in once with your business address, and your email will open here.", "Connect in Mail settings"];
    return (
      <Page narrow>
        <PageHeader title="Mail" />
        <div className="mail-start">
          <NavIcon name="mail" size={32} />
          <h2>{title}</h2>
          <p>{text}</p>
          <Link href="/admin/mail/settings" className="mail-btn" data-kind="main">
            {action}
          </Link>
        </div>
      </Page>
    );
  }

  const [signatures, states] = await Promise.all([readSignatures(db, actor.userId, mailboxes), readStates(db, mailboxes.map((m) => m.address))]);
  return (
    <MailApp
      assistant={assistantOn(actor)}
      panes={readPanes((await cookies()).get(PANES_COOKIE)?.value)}
      mailboxes={mailboxes}
      identities={mailboxes.map((m) => ({ key: m.key, address: m.address, name: m.name, signature: signatureHtml(signatures[m.key], m.address), signatureOnReplies: signatures[m.key].onReplies }))}
      initialUnread={Object.fromEntries(mailboxes.map((m) => [m.key, states.get(m.address)?.unread ?? 0]))}
    />
  );
}
