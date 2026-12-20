"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, LockKeyhole, ShieldCheck } from "lucide-react";
import { ApiRequestError, restoreSession, sessionExpiredEvent, sessionStorageKey, staffLockChannel } from "@/lib/api";
import { ConnectionStatus, useConnectionStatus } from "@/components/connection-status";
import { message, roles, staffAction, staffRead, type Access } from "./access";
import { Enrolment } from "./enrolment";
import { Console } from "./console";

export function StaffWorkspace() {
  const connection = useConnectionStatus();
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; access?: Access; error?: string; status?: number }>();
  const [locking, setLocking] = useState(false);
  const [lockIssue, setLockIssue] = useState("");
  const key = revision + "-" + connection.revision;
  const current = loaded?.key === key ? loaded : undefined;
  const access = current?.access;
  const reload = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      const session = await restoreSession(controller.signal);
      if (!session) throw new ApiRequestError("Sign in to continue.", 401);
      if (!session.user.staffWorkspace) throw new ApiRequestError("Staff access is unavailable for this account.", 403);
      return staffRead<Access>("me", controller.signal);
    };
    void check().then(access => {
      if (!controller.signal.aborted) setLoaded({ key, access });
    }, issue => {
      if (!controller.signal.aborted) setLoaded({ key, error: message(issue), status: issue instanceof ApiRequestError ? issue.status : 0 });
    });
    return () => controller.abort();
  }, [key]);

  useEffect(() => {
    const expired = () => setLoaded({ key, status: 401 });
    const storage = (event: StorageEvent) => { if (!event.key || event.key === sessionStorageKey) reload(); };
    const resume = (event: PageTransitionEvent) => { if (event.persisted) reload(); };
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(staffLockChannel) : null;
    channel?.addEventListener("message", reload);
    window.addEventListener("storage", storage);
    window.addEventListener(sessionExpiredEvent, expired);
    window.addEventListener("pageshow", resume);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener(sessionExpiredEvent, expired);
      window.removeEventListener("pageshow", resume);
      channel?.close();
    };
  }, [key, reload]);

  useEffect(() => {
    if (!access?.unlockedUntil) return;
    const timer = window.setTimeout(reload, access.remainingMs + 500);
    return () => window.clearTimeout(timer);
  }, [access, reload]);

  async function lock() {
    setLockIssue("");
    setLocking(true);
    try {
      await staffAction("lock", {});
      reload();
      if (typeof BroadcastChannel === "function") {
        const channel = new BroadcastChannel(staffLockChannel);
        channel.postMessage("locked");
        channel.close();
      }
    }
    catch (issue) { setLockIssue(message(issue)); }
    finally { setLocking(false); }
  }

  const unlocked = access?.unlockedUntil && access.grant?.state === "active";
  return <>
    <div className="staff-top">
      <Link prefetch={false} href="/?view=profile"><ArrowLeft size={17} /> Profile</Link>
      {unlocked && <button type="button" disabled={locking} onClick={lock}><LockKeyhole size={16} /> Lock workspace</button>}
    </div>
    <ConnectionStatus connection={connection} />
    {lockIssue && <p role="alert">{lockIssue}</p>}
    {!current ? <p role="status">Checking staff access…</p>
      : !access ? <section className="staff-box">
        <ShieldCheck size={32} aria-hidden="true" />
        <h1>{current.status === 401 ? "Sign in to continue" : "Staff access unavailable"}</h1>
        <p>{current.status === 401 ? "Use the email on your invitation. New to CampusFind? Create your account from Profile, then open Staff access." :
          current.status === 404 ? "This campus workspace is not enabled." : current.error}</p>
        <div className="staff-actions">
          <Link prefetch={false} className="staff-primary" href="/?view=profile">Open profile</Link>
          <button type="button" onClick={reload}>Check again</button>
        </div>
      </section>
      : unlocked && access.grant ? <Console access={access} role={access.grant.role} />
      : <section className="staff-box">
        <div className="staff-eyebrow"><ShieldCheck size={18} /> {access.grant ? roles[access.grant.role] : "Staff access"}</div>
        <Enrolment access={access} reload={reload} />
      </section>}
  </>;
}
