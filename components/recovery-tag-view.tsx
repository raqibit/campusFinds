"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ConnectionStatus, useConnectionStatus } from "@/components/connection-status";
import { ApiRequestError, checkRecoveryTag, notifyTagOwner } from "@/lib/api";

export function RecoveryTagView() {
  const connection = useConnectionStatus();
  const [state, setState] = useState<"checking" | "active" | "unavailable" | "error">("checking");
  const [attempt, setAttempt] = useState(0);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const tag = window.location.hash.slice(1);
    const controller = new AbortController();
    if (!/^[a-z0-9_-]{32}$/i.test(tag)) {
      const timer = window.setTimeout(() => setState("unavailable"), 0);
      return () => window.clearTimeout(timer);
    }
    void checkRecoveryTag(tag, controller.signal).then(() => {
      if (!controller.signal.aborted) setState("active");
    }).catch(issue => {
      if (!controller.signal.aborted) setState(issue instanceof ApiRequestError && issue.status === 404 ? "unavailable" : "error");
    });
    return () => controller.abort();
  }, [attempt, connection.revision]);

  async function notify() {
    if (sending || sent) return;
    setSending(true);
    setNotice("");
    try {
      await notifyTagOwner(window.location.hash.slice(1));
      setSent(true);
      setNotice("The owner has a notification in CampusFind.");
    } catch (issue) {
      setNotice(issue instanceof Error ? issue.message : "We could not notify the owner. Try again.");
    } finally { setSending(false); }
  }

  return <div className="phone-stage">
    <div className="mobile-app">
      <ConnectionStatus connection={connection} />
      <div className="app-scroll">
      <main className="mobile-page create-page">
        <h1>{state === "active" ? "You’ve found an item registered on CampusFind." : "CampusFind recovery tag"}</h1>
        {state === "checking" && <p role="status">Checking recovery tag…</p>}
        {state === "unavailable" && <p>This tag is unavailable. You can still report the found item.</p>}
        {state === "error" && <p>The recovery tag could not be checked. <button type="button" className="secondary-app-button" onClick={() => {
          setState("checking");
          if (connection.waiting) void connection.retry().then(() => setAttempt(value => value + 1));
          else setAttempt(value => value + 1);
        }}>Retry</button></p>}
        {state === "active" && <button type="button" className="primary-app-button" onClick={() => void notify()} disabled={sending || sent || connection.waiting}>
          {sending ? "Sending…" : sent ? "Owner notified" : "Notify the owner"}
        </button>}
        {notice && <p role="status">{notice}</p>}
        <p>Keep any personal details on the item private. You can take the item to a staffed campus pickup point.</p>
        <Link href="/?post=found" className="secondary-app-button">Report the found item</Link>
      </main>
      </div>
    </div>
  </div>;
}
