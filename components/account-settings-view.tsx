import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { MoonIcon, SunIcon, ViewfinderCircleIcon } from "@heroicons/react/24/outline";
import { Monitor, Bell, ChevronRight, CircleHelp, IdCard, KeyRound, LogOut, Palette, ShieldCheck, Sparkles, Trash2, UserRound } from "lucide-react";
import { CompactHeader } from "@/components/campusfind-ui";
import { ProfileAvatar } from "@/components/profile-view";
import { clearReportDraft } from "@/lib/report-draft";
import { apiConfigured, appleSignInEnabled, cancelAccountDeletion, changePassword, getAccountDeletion, requestAccountDeletion, saveMyProfile, type AccountDeletionStatus, type ApiSession } from "@/lib/api";
import { profileAccents, profileThemes, type ProfileDetails } from "@/server/src/config/profile-options";

const appearanceModes = {
  system: { label: "System", icon: Monitor },
  light: { label: "Light", icon: SunIcon },
  dark: { label: "Dark", icon: MoonIcon },
  dim: { label: "Dim", icon: ViewfinderCircleIcon },
};

export function AccountSettingsView({ session, profile, onBack, onManageProfile, onSaved, onAlerts, onReplay, onSignOut, onPasswordChanged, onLinkApple }: {
  session: ApiSession;
  profile: ProfileDetails | null;
  onBack: () => void;
  onManageProfile: () => void;
  onSaved: (profile: ProfileDetails) => void;
  onAlerts: () => void;
  onReplay: () => void;
  onSignOut: (allDevices?: boolean) => Promise<void>;
  onPasswordChanged: (id: string) => void;
  onLinkApple: () => void;
}) {
  const [view, setView] = useState<"settings" | "password">("settings");
  const [confirm, setConfirm] = useState<"sign-out" | "sign-out-all" | "deletion" | "drafts" | null>(null);
  const [deletion, setDeletion] = useState<AccountDeletionStatus | null>(null);
  const [deletionError, setDeletionError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const canManage = apiConfigured && session.token !== "campusfind-demo-session";
  const { token } = session;
  const signOutAll = confirm === "sign-out-all";

  async function confirmSignOut() {
    setBusy(true);
    try { await onSignOut(signOutAll); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    void getAccountDeletion(token).then((value) => { if (active) setDeletion(value); })
      .catch((issue) => { if (active) setDeletionError(issue instanceof Error ? issue.message : "The deletion status could not be loaded."); });
    return () => { active = false; };
  }, [attempt, canManage, token]);

  async function saveAppearance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setNotice(""); setError("");
    try { onSaved(await saveMyProfile(token, form)); setNotice("Appearance saved."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Appearance could not be saved."); }
    finally { setBusy(false); }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const currentPassword = String(form.get("currentPassword") || "");
    const newPassword = String(form.get("newPassword") || "");
    if (newPassword !== form.get("confirmPassword")) { setError("The new passwords do not match."); return; }
    if (new TextEncoder().encode(newPassword).byteLength > 72) { setError("Choose a shorter password. The maximum is 72 bytes."); return; }
    setBusy(true); setError("");
    try { await changePassword(token, { currentPassword, newPassword }); onPasswordChanged(session.user.id); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Your password could not be updated."); }
    finally { setBusy(false); }
  }

  async function changeDeletion(cancel: boolean) {
    setBusy(true); setDeletionError("");
    try {
      if (cancel) { await cancelAccountDeletion(token); setDeletion({ status: "none" }); }
      else { setDeletion(await requestAccountDeletion(token)); setConfirm(null); }
    } catch (issue) {
      setDeletionError(issue instanceof Error ? issue.message : "The request could not be updated.");
      setAttempt((value) => value + 1);
    } finally { setBusy(false); }
  }

  if (view === "password") return <main className="mobile-page student-profile-page student-settings">
    <CompactHeader title="Change password" backDisabled={busy} onBack={() => { setError(""); setView("settings"); }} />
    <form className="mobile-form account-editor student-inputs" onSubmit={(event) => void savePassword(event)}>
      <p>You’ll sign in again on all devices after updating your password.</p>
      <input type="hidden" name="email" value={session.user.email} autoComplete="username" />
      <label><span>Current password</span><input name="currentPassword" type="password" autoComplete="current-password" required /></label>
      <label><span>New password</span><input name="newPassword" type="password" autoComplete="new-password" minLength={8} required /></label>
      <label><span>Confirm new password</span><input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required /></label>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <button className="primary-app-button" type="submit" disabled={busy}>{busy ? "Updating…" : "Update password"}</button>
    </form>
  </main>;

  return <main className="mobile-page student-profile-page student-settings">
    <CompactHeader title="Settings" onBack={onBack} backDisabled={busy} />
    <div className="student-settings-identity">
      <ProfileAvatar name={profile?.fullName ?? session.user.fullName} style={profile?.avatar} photo={profile?.photo} />
      <div><strong>{profile?.fullName ?? session.user.fullName}</strong><p>{session.user.email}</p></div>
    </div>
    <div className="student-settings-groups">
      <section aria-labelledby="settings-account-title">
        <h2 id="settings-account-title">Account</h2>
        <div className="student-settings-list">
          {canManage && <>
            <button type="button" className="student-settings-row" onClick={onManageProfile} disabled={!profile || busy}><UserRound aria-hidden="true" /> <span>Manage profile</span><ChevronRight aria-hidden="true" /></button>
            <button type="button" className="student-settings-row" onClick={() => { setView("password"); setError(""); }} disabled={busy}><KeyRound aria-hidden="true" /> <span>Change password</span><ChevronRight aria-hidden="true" /></button>
            <button type="button" className="student-settings-row" onClick={onAlerts} disabled={busy}><Bell aria-hidden="true" /> <span>Alert settings</span><ChevronRight aria-hidden="true" /></button>
            {appleSignInEnabled && <button type="button" className="student-settings-row" disabled={busy || session.user.linkedProviders?.includes("apple")} onClick={onLinkApple}><ShieldCheck aria-hidden="true" /> <span>{session.user.linkedProviders?.includes("apple") ? "Apple connected" : "Connect Apple"}</span><ChevronRight aria-hidden="true" /></button>}
          </>}
          <details>
            <summary className="student-settings-row"><IdCard aria-hidden="true" /> <span>Account details</span><ChevronRight aria-hidden="true" /></summary>
            <dl className="student-about student-settings-detail">
              <div><dt>School email</dt><dd>{session.user.email}</dd></div>
              {session.user.matricNumber && <div><dt>{session.user.membership === "staff" ? "Staff number" : "Matric number"}</dt><dd>{session.user.matricNumber}</dd></div>}
            </dl>
          </details>
        </div>
      </section>
      {canManage && profile && <section aria-labelledby="settings-appearance-title">
        <h2 id="settings-appearance-title">Preferences</h2>
        <div className="student-settings-list">
          <details>
            <summary className="student-settings-row"><Palette aria-hidden="true" /> <span>Theme</span><small>{appearanceModes[profile.theme].label}</small><ChevronRight aria-hidden="true" /></summary>
            <div className="student-settings-detail">
              <form key={profile.accent + profile.theme} className="student-appearance" onSubmit={(event) => void saveAppearance(event)}>
                <fieldset disabled={busy}><legend>Accent</legend><div className="accent-options">{profileAccents.map(accent => <label key={accent} data-choice={accent}><input type="radio" name="accent" value={accent} defaultChecked={accent === profile.accent} /><span aria-hidden="true" />{accent}</label>)}</div></fieldset>
                <fieldset disabled={busy}>
                  <legend>Display mode</legend>
                  <div className="theme-options">{profileThemes.map(theme => {
                    const { label, icon: Icon } = appearanceModes[theme];
                    return <label key={theme}>
                      <input type="radio" name="theme" value={theme} defaultChecked={theme === profile.theme} />
                      <span className="theme-sample" data-mode={theme} aria-hidden="true"><Icon /><i /><i /></span>
                      <span>{label}</span>
                    </label>;
                  })}</div>
                </fieldset>
                <button type="submit" className="secondary-app-button" disabled={busy}>Save appearance</button>
              </form>
              {error && <p className="workflow-error" role="alert">{error}</p>}
              <p className={notice ? "workflow-note" : "sr-only"} role="status">{notice}</p>
            </div>
          </details>
        </div>
      </section>}
      <section aria-labelledby="settings-support-title">
        <h2 id="settings-support-title">Support</h2>
        <div className="student-settings-list">
          <details>
            <summary className="student-settings-row"><Trash2 aria-hidden="true" /> <span>Saved report drafts</span><ChevronRight aria-hidden="true" /></summary>
            <div className="student-settings-detail">
              <p>CampusFind can save public report fields on this device until you publish or delete the draft.</p>
              {confirm === "drafts" ? <div className="settings-confirm">
                <p>Delete the drafts saved for your account on this device?</p>
                <button type="button" className="student-danger-button" onClick={() => {
                  clearReportDraft(session.user.id);
                  setConfirm(null);
                  setNotice("Saved drafts cleared.");
                }}>Delete saved drafts</button>
                <button type="button" className="secondary-app-button" onClick={() => setConfirm(null)}>Keep drafts</button>
              </div> : <button type="button" className="secondary-app-button" onClick={() => { setNotice(""); setConfirm("drafts"); }}>Clear saved drafts</button>}
              {notice === "Saved drafts cleared." && <p role="status">{notice}</p>}
            </div>
          </details>
          <details>
            <summary className="student-settings-row"><CircleHelp aria-hidden="true" /> <span>Help and safety</span><ChevronRight aria-hidden="true" /></summary>
            <div className="student-settings-detail"><p>Keep contact information and passcodes out of posts. Meet at an agreed staffed university location for a handover.</p>
              <Link href="/help">Read help and safe recovery guidance</Link>
            </div>
          </details>
          <button type="button" className="student-settings-row" onClick={onReplay} disabled={busy}><Sparkles aria-hidden="true" /> <span>Replay welcome tour</span><ChevronRight aria-hidden="true" /></button>
        </div>
      </section>
      <section aria-labelledby="settings-access-title">
        <h2 id="settings-access-title">Account access</h2>
        <div className="student-settings-list">
          {canManage && <details className="deletion-section">
            <summary className="student-settings-row"><Trash2 aria-hidden="true" /> <span>Account deletion</span>{deletion?.status === "pending" && <small>Pending</small>}<ChevronRight aria-hidden="true" /></summary>
            <div className="student-settings-detail">
              <p>An administrator reviews each request. Approval closes your account and removes your sign-in details and profile. Report and recovery records remain for campus operations.</p>
              {deletion?.status === "pending" ? <><p role="status" className="deletion-state">Awaiting administrator review</p><button type="button" className="secondary-app-button" disabled={busy} onClick={() => void changeDeletion(true)}>Cancel deletion request</button></>
                : deletion ? <>{deletion.status === "declined" && <p role="status" className="deletion-state">Your previous request was declined.</p>}
                  {confirm === "deletion" ? <div className="settings-confirm"><p>Send your account deletion request for review?</p><button className="student-danger-button" type="button" disabled={busy} onClick={() => void changeDeletion(false)}>Send deletion request</button><button className="secondary-app-button" type="button" disabled={busy} onClick={() => setConfirm(null)}>Keep my account</button></div>
                    : <button className="student-danger-button" type="button" onClick={() => setConfirm("deletion")} disabled={busy}>Request account deletion</button>}</>
                  : !deletionError && <p role="status">Checking request status…</p>}
              {deletionError && <><p className="workflow-error" role="alert">{deletionError}</p><button type="button" className="secondary-app-button" onClick={() => { setDeletionError(""); setAttempt((value) => value + 1); }} disabled={busy}>Refresh request status</button></>}
            </div>
          </details>}
          {confirm === "sign-out" || signOutAll ? <div className="student-settings-detail settings-confirm">
            <p>{signOutAll ? "End all your CampusFind sessions? You’ll need to sign in again on each device." : "Sign out of this device?"}</p>
            <button type="button" className="student-danger-button" disabled={busy} onClick={() => void confirmSignOut()}>{signOutAll ? "Sign out on all devices" : "Sign out"}</button>
            <button type="button" className="secondary-app-button" disabled={busy} onClick={() => setConfirm(null)}>Stay signed in</button>
          </div> : <>
            <button type="button" className="student-settings-row" onClick={() => setConfirm("sign-out")} disabled={busy}><LogOut aria-hidden="true" /> <span>Sign out</span><ChevronRight aria-hidden="true" /></button>
            {canManage && <button type="button" className="student-settings-row" onClick={() => setConfirm("sign-out-all")} disabled={busy}><ShieldCheck aria-hidden="true" /> <span>Sign out on all devices</span><ChevronRight aria-hidden="true" /></button>}
          </>}
        </div>
      </section>
    </div>
  </main>;
}
