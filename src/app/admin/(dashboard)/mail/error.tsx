"use client";

export default function MailError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="adm-page adm-page--narrow">
      <div className="mail-start" role="alert">
        <h2>Mail couldn&rsquo;t be opened</h2>
        <p>The rest of the back office still works, and so does the Lark app.</p>
        <button type="button" className="mail-btn" data-kind="main" onClick={() => retry()}>
          Try again
        </button>
      </div>
    </div>
  );
}
