import { useEffect, useState, type FormEvent } from "react";
import { profileQrMatrix } from "@/lib/profile-qr";
import { message, staffAction, type Access } from "./access";

interface Setup { key: string; token: string; expires: number }

function SetupCode({ secret, email }: { secret: string; email: string }) {
  const matrix = profileQrMatrix("otpauth://totp/CampusFind:" + encodeURIComponent(email) + "?secret=" + secret + "&issuer=CampusFind");
  return <>
    {matrix && <svg className="staff-qr" viewBox={"-4 -4 " + (matrix.length + 8) + " " + (matrix.length + 8)}
      aria-label="Scan in your authenticator or use the setup key below" role="img" shapeRendering="crispEdges">
      <path fill="#111" d={matrix.map((row, y) => row.map((dark, x) => dark ? "M" + x + " " + y + "h1v1h-1z" : "").join("")).join("")} />
    </svg>}
    <details open={!matrix}><summary>Enter the setup key manually</summary><code>{secret}</code></details>
  </>;
}

export function Enrolment({ access, reload }: { access: Access; reload: () => void }) {
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const [recovery, setRecovery] = useState(false);
  const [resend, setResend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = access.grant?.state === "active";
  const invite = access.grant?.state === "pending";
  const requestOwner = access.owner && !active && (!invite || resend);
  const unlock = active && !recovery;
  const needsCode = setup || unlock;

  useEffect(() => {
    if (!setup && !codes) return;
    const timer = window.setTimeout(reload, setup ? 10 * 60_000 : 5 * 60_000);
    return () => window.clearTimeout(timer);
  }, [codes, reload, setup]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const password = data.get("password");
    const code = String(data.get("code") ?? "").trim();
    setBusy(true);
    setError("");
    try {
      if (setup) {
        const result = await staffAction<{ recoveryCodes: string[] }>("activate", { token: setup.token, expires: setup.expires, recovery, code });
        if (!result) throw new Error("Check your access again.");
        setSetup(undefined);
        setCodes(result.recoveryCodes);
      } else if (requestOwner) {
        await staffAction("owner-invite", { password });
        reload();
      } else if (unlock) {
        await staffAction("unlock", { password, code });
        reload();
      } else {
        setSetup(await staffAction<Setup>("setup", { password, code, recovery }));
      }
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }

  if (codes) return <>
    <h1>Save your recovery codes</h1>
    <p>Store these privately, away from your phone. They are shown once for five minutes. Using a recovery code to replace your authenticator invalidates this set.</p>
    <div className="staff-codes">{codes.map(code => <code key={code}>{code}</code>)}</div>
    <button type="button" className="staff-primary" onClick={reload}>I’ve saved my codes</button>
  </>;
  if (!access.owner && !active && !invite) return <>
    <h1>{access.grant?.state === "expired" ? "Access expired" : "Invitation required"}</h1>
    <p>Ask the project owner to send an invitation to {access.email}. Your campus account remains available.</p>
    <button type="button" onClick={reload}>Check again</button>
  </>;

  return <>
    <h1>{setup ? "Connect an authenticator" : requestOwner ? "Set up owner access" : unlock ? "Unlock staff access" : recovery ? "Replace your authenticator" : "Accept your invitation"}</h1>
    <p>{access.email}</p>
    {setup ? <>
      <p>Add CampusFind in your authenticator app. Keep this setup key private. The setup expires in ten minutes.</p>
      <SetupCode secret={setup.key} email={access.email} />
    </> : <p>{requestOwner ? "Confirm your campus password to send an activation code to this address." :
      unlock ? "Enter your password and a fresh authenticator code. Staff access lasts 15 minutes." :
      recovery ? "Use one saved recovery code and your password to set up a replacement." :
      "Use the 24-character code sent to this address. Invitations last 24 hours."}</p>}
    <form onSubmit={submit} key={setup ? "confirm" : requestOwner ? "owner" : recovery ? "replace" : "verify"}>
      {!setup && <label>Campus password<input type="password" name="password" required autoComplete="current-password" maxLength={128} /></label>}
      {!requestOwner && <label>{needsCode ? "Authenticator code" : recovery ? "Recovery code" : "Invitation code"}
        <input name="code" required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false}
          inputMode={needsCode ? "numeric" : "text"} pattern={needsCode ? "[0-9]{6}" : "[a-fA-F0-9]{24}"} maxLength={needsCode ? 6 : 24} />
      </label>}
      {error && <p role="alert">{error}</p>}
      <button className="staff-primary" type="submit" disabled={busy}>{busy ? "Please wait…" : setup ? "Confirm authenticator" : requestOwner ? "Email activation code" : unlock ? "Unlock workspace" : "Continue"}</button>
      {setup ? <button type="button" disabled={busy} onClick={reload}>Cancel setup</button>
        : active ? <button type="button" disabled={busy} onClick={() => { setRecovery(!recovery); setError(""); }}>{recovery ? "Use authenticator" : "Use a recovery code"}</button>
        : access.owner && invite && <button type="button" disabled={busy} onClick={() => { setResend(!resend); setError(""); }}>{resend ? "Use existing code" : "Resend invitation"}</button>}
    </form>
  </>;
}
