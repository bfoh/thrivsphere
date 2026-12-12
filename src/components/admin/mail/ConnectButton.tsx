"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { disconnectMail } from "@/app/actions/mail";
import { mailApi, problemText } from "./api";
import { ConfirmDialog } from "./ConfirmDialog";

export function ConnectButton({ label }: { label: string }) {
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState("");
  const connect = async () => {
    setBusy(true);
    setProblem("");
    try {
      const { url } = await mailApi<{ url: string }>("/api/lark/connect", { method: "POST" });
      window.location.assign(url);
    } catch (err) {
      setProblem(problemText(err));
      setBusy(false);
    }
  };
  return (
    <div>
      <button type="button" className="pill pill-teal" onClick={connect} disabled={busy} style={{ padding: "11px 20px", fontSize: 14 }}>
        {busy ? "Opening Lark…" : label}
      </button>
      {problem && (
        <p className="adm-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

export function DisconnectButton() {
  const router = useRouter();
  const [asking, setAsking] = React.useState(false);
  const [problem, setProblem] = React.useState("");
  const [pending, start] = React.useTransition();
  const disconnect = () =>
    start(async () => {
      const r = await disconnectMail();
      setAsking(false);
      setProblem(r.status === "error" ? r.message : "");
      router.refresh();
    });
  return (
    <div>
      <button type="button" className="pill pill-ghost" onClick={() => setAsking(true)} disabled={pending} style={{ padding: "11px 20px", fontSize: 14 }}>
        {pending ? "Disconnecting…" : "Disconnect"}
      </button>
      {problem && (
        <p className="adm-error" role="alert">
          {problem}
        </p>
      )}
      {asking && (
        <ConfirmDialog title="Disconnect Lark Mail?" confirm="Disconnect" busy={pending} onConfirm={disconnect} onClose={() => setAsking(false)}>
          You won&rsquo;t be able to read or send email here until you connect again. Nothing in Lark is deleted.
        </ConfirmDialog>
      )}
    </div>
  );
}
