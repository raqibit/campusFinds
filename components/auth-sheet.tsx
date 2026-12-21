import { campusEmailDomain, campusName, isIbadanCampus } from "@/lib/campus";
import { dlcStudentDomain, regularStudentDomains, studentEmailGuidance } from "@/server/src/config/student-domains";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Apple, ArrowLeft, ArrowRight, BadgeCheck, Mail, ShieldCheck, X } from "lucide-react";
import { apiConfigured, ApiRequestError, appleSignInEnabled, login, register, request, type ApiEmailRequestResult, type ApiSession } from "@/lib/api";
import { appealReasons } from "@/server/src/config/student-review";
import { CampusEmblem } from "@/components/campusfind-ui";
import { ConnectionStatus, type useConnectionStatus } from "@/components/connection-status";

type AuthMode = "options" | "signin" | "signup" | "verify" | "reset";

export type AuthReason = "post" | "claim" | "account";


type PendingEmailRegistration = { fullName: string; email: string; matricNumber?: string; password: string };

export function AuthSheet({ connection, reason, onClose, onAuthenticated, onAppleSignIn, onResetRequest, onResetPassword, onResendVerification, onVerifyEmail }: {
  reason: AuthReason;
  connection: ReturnType<typeof useConnectionStatus>;
  onClose: () => void;
  onAuthenticated: (session: ApiSession) => Promise<void>;
  onAppleSignIn: () => Promise<void>;
  onResetRequest: (email: string) => Promise<ApiEmailRequestResult>;
  onResetPassword: (input: { email: string; code: string; password: string }) => Promise<void>;
  onResendVerification: (email: string) => Promise<ApiEmailRequestResult>;
  onVerifyEmail: (input: { email: string; code: string; registration?: { fullName: string; matricNumber?: string; password: string } }) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeHandler = useRef(onClose);
  const [mode, setMode] = useState<AuthMode>("options");
  const [loading, setLoading] = useState(false);
  const [slowRequest, setSlowRequest] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [localInbox, setLocalInbox] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [pendingEmailRegistration, setPendingEmailRegistration] = useState<PendingEmailRegistration | null>(null);
  const [signupEmail, setSignupEmail] = useState("");
  const [appealing, setAppealing] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [resetCodeSent, setResetCodeSent] = useState(false);
  const [resendAvailableAt, setResendAvailableAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setSlowRequest(true), 1200);
    return () => window.clearTimeout(timer);
  }, [loading]);

  function handleFailure(issue: unknown, fallback: string) {
    if (issue instanceof ApiRequestError && issue.code === "API_UNAVAILABLE") {
      setError("Please submit again when you’re connected.");
    } else {
      setError(issue instanceof Error ? issue.message : fallback);
    }
  }

  useEffect(() => {
    closeHandler.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      ".auth-sheet button:not([disabled]), .auth-sheet a[href], .auth-sheet input:not([disabled]), .auth-sheet select:not([disabled]), .auth-sheet textarea:not([disabled])",
    ));
    focusable()[0]?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeHandler.current();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = focusable();
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    if (!resendAvailableAt || resendAvailableAt <= Date.now()) return;
    const updateClock = () => setNow(Date.now());
    const timer = window.setInterval(updateClock, 1_000);
    document.addEventListener("visibilitychange", updateClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", updateClock);
    };
  }, [resendAvailableAt]);

  function startResendCooldown() {
    const currentTime = Date.now();
    setNow(currentTime);
    setResendAvailableAt(currentTime + 60_000);
  }

  const reasonCopy = reason === "post" ? "Create an account to publish a trusted campus report." : reason === "claim" ? "Create an account so your ownership claim can be reviewed securely." : "Sign in to keep your reports and alerts in one place.";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || connection.waiting) return;
    setSlowRequest(false);
    setLoading(true);
    setError("");
    setNotice("");
    const element = event.currentTarget;
    const form = new FormData(element);
    try {
      if (!apiConfigured) {
        throw new Error("Account services are unavailable. Please try again after CampusFind finishes connecting.");
      }
      if (mode === "signin" && appealing) {
        await request("/auth/appeal", {
          method: "POST",
          body: JSON.stringify({ email: form.get("email"), password: form.get("password"), basis: form.get("basis") }),
        });
        element.reset();
        setAppealing(false);
        setShowPassword(false);
        setNotice("Your appeal is awaiting review. Sign in again later to check the decision.");
      } else if (mode === "signin") {
        await onAuthenticated(await login({ email: String(form.get("email")), password: String(form.get("password")) }));
      } else {
        const matricNumber = String(form.get("matricNumber") || "").trim();
        const registration: PendingEmailRegistration = {
          fullName: String(form.get("fullName") || ""),
          email: String(form.get("email") || ""),
          ...(matricNumber ? { matricNumber } : {}),
          password: String(form.get("password") || ""),
        };
        const result = await register(registration);
        setLocalInbox(Boolean(result.localInbox));
        setPendingEmailRegistration(registration);
        setVerificationEmail(result.email);
        setShowPassword(false);
        setMode("verify");
        startResendCooldown();
        if (result.delivery === "development_log") setNotice("Your local verification code is in the API terminal.");
        if (result.delivery === "cooldown") setNotice("A code was sent recently. Check your inbox before requesting another one.");
      }
    } catch (issue) {
      if (issue instanceof ApiRequestError && issue.code === "ACCOUNT_RESTRICTED") {
        setShowPassword(false);
        setAppealing(true);
      }
      handleFailure(issue, "We could not complete sign-in.");
    } finally {
      setLoading(false);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || connection.waiting) return;
    setSlowRequest(false);
    setLoading(true);
    setError("");
    setNotice("");
    const form = new FormData(event.currentTarget);
    try {
      if (!pendingEmailRegistration) {
        throw new Error("For your security, start registration again before using this verification code.");
      }
      await onVerifyEmail({
        email: verificationEmail,
        code: String(form.get("code") || ""),
        registration: pendingEmailRegistration,
      });
    } catch (issue) {
      if (issue instanceof ApiRequestError && ["SESSION_UNCONFIRMED", "SESSION_MISMATCH"].includes(issue.code ?? "")) {
        // The server consumed the verification code before checking the new session.
        setPendingEmailRegistration(null);
        setMode("signin");
        setNotice("Your email is verified. You can sign in without another code.");
      }
      handleFailure(issue, "We could not verify this email.");
    } finally {
      setLoading(false);
    }
  }

  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || connection.waiting) return;
    setSlowRequest(false);
    setLoading(true);
    setError("");
    setNotice("");
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "");
    try {
      if (!resetCodeSent) {
        const result = await onResetRequest(email);
        setLocalInbox(Boolean(result.localInbox));
        setVerificationEmail(email);
        setResetCodeSent(true);
      } else {
        await onResetPassword({ email: verificationEmail, code: String(form.get("code") || ""), password: String(form.get("password") || "") });
        setMode("signin");
        setResetCodeSent(false);
        setNotice("Password updated. Sign in with your new password.");
      }
    } catch (issue) {
      handleFailure(issue, "The password reset could not be completed.");
    } finally {
      setLoading(false);
    }
  }

  async function resend() {
    if (loading || connection.waiting) return;
    setSlowRequest(false);
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const result = await onResendVerification(verificationEmail);
      setLocalInbox(Boolean(result.localInbox));
      startResendCooldown();
      setNotice(result.localInbox ? "Check the local inbox for the latest code." : "If this school email is awaiting verification, a new code has been sent.");
    }
    catch (issue) { handleFailure(issue, "A new code could not be sent."); }
    finally { setLoading(false); }
  }

  const resendSeconds = Math.max(0, Math.ceil((resendAvailableAt - now) / 1_000));
  const inboxLink = localInbox && <a className="auth-inbox-link" href="http://127.0.0.1:8025/" target="_blank" rel="noreferrer">Open local inbox <ArrowRight size={16} aria-hidden="true" /></a>;
  const emailPlaceholder = "name@" + (isIbadanCampus ? regularStudentDomains[0] : campusEmailDomain);
  const isDlcSignup = isIbadanCampus && mode === "signup" && signupEmail.trim().toLowerCase().endsWith("@" + dlcStudentDomain);
  const title = mode === "options"
    ? "Your campus account"
    : mode === "signin"
      ? appealing ? "Request a review" : "Sign in"
      : mode === "signup"
        ? "Create your account"
        : mode === "verify"
          ? "Verify your school email"
          : "Reset your password";
  return <div className="sheet-layer" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="auth-sheet-title">
    <button type="button" className="sheet-scrim" aria-label="Close sign in" onClick={onClose} />
    <section className="auth-sheet">
      <span className="sheet-handle" />
      <div className="sheet-heading"><div><CampusEmblem /><span><small>{campusName}</small><h2 id="auth-sheet-title">{title}</h2></span></div><button type="button" aria-label="Close sign-in dialog" onClick={onClose}><X size={19} /></button></div>
      <ConnectionStatus connection={connection} />
      {loading && slowRequest && !connection.waiting && <p className="auth-wait" role="status"><span aria-hidden="true" />Waiting for a response from CampusFind…</p>}
      {mode === "signup" && (
        <div className="campus-email-callout">
          <ShieldCheck size={18} aria-hidden="true" />
          <p>{isIbadanCampus ? studentEmailGuidance : "Use your school email."} Staff should use their approved address.</p>
        </div>
      )}
      {mode === "options" && <>
        <p className="auth-reason">{apiConfigured ? reasonCopy : "Campus accounts are unavailable in this preview."}</p>
        {apiConfigured && <>
          <button type="button" className="email-button" onClick={() => setMode("signin")}><Mail size={18} />Log in with school email</button>
          <button type="button" className="existing-link" onClick={() => setMode("signup")}>Sign up for a campus account</button>
          {appleSignInEnabled && <div className="auth-divider"><span />or<span /></div>}
          {appleSignInEnabled && <button type="button" className="apple-button" disabled={loading || connection.waiting} onClick={() => void onAppleSignIn()}><Apple size={18} aria-hidden="true" />Continue with Apple</button>}
        </>}
        <button type="button" className={apiConfigured ? "guest-choice" : "primary-app-button"} onClick={onClose}>Continue as guest</button>
      </>}
      {mode === "verify" && <form className="auth-form" onSubmit={(event) => void verify(event)}>
        <div className="verification-state"><BadgeCheck size={19} /><span><b>{localInbox ? "Check the local inbox" : "Check your school inbox"}</b><small>{localInbox ? "The development inbox collects mail for this device." : "We protect reports, claims and case chat with verified accounts."}</small></span></div>
        <p className="auth-reason">Enter the six-digit code for <strong>{verificationEmail}</strong>.</p>
        {inboxLink}
        <label><span>Verification code</span><input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required placeholder="000000" /></label>
        {notice && <p className="auth-notice" role="status">{notice}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="primary-app-button" disabled={loading || connection.waiting}>{loading ? "Checking…" : "Verify email"}<ArrowRight size={17} /></button>
        <button type="button" className="back-to-options" disabled={loading || connection.waiting || resendSeconds > 0} onClick={() => void resend()}>{resendSeconds > 0 ? `Resend available in ${resendSeconds}s` : "Resend code"}</button>
        <button type="button" className="back-to-options" disabled={loading} onClick={() => { setPendingEmailRegistration(null); setMode("signup"); setError(""); setNotice(""); }}>Use a different email</button>
      </form>}
      {mode === "reset" && <form className="auth-form" onSubmit={(event) => void reset(event)}>
        {!resetCodeSent ? <><p className="auth-reason">Use your verified school email to set or reset your CampusFind password.</p><label><span>School email</span><input name="email" type="email" autoComplete="email" required placeholder={emailPlaceholder} /></label></> : <>
          <p className="auth-reason">If you have an account, enter the code for {verificationEmail} and choose a new password.</p>
          {inboxLink}
          <input type="hidden" name="email" value={verificationEmail} />
          <label><span>Reset code</span><input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required placeholder="000000" /></label>
          <label><span>New password</span><input name="password" type="password" autoComplete="new-password" minLength={8} required placeholder="At least 8 characters" /></label>
        </>}
        {notice && <p className="auth-notice" role="status">{notice}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="primary-app-button" disabled={loading || connection.waiting}>{loading ? "Please wait…" : resetCodeSent ? "Update password" : "Send reset code"}<ArrowRight size={17} /></button>
        <button type="button" className="back-to-options" onClick={() => { setMode("signin"); setResetCodeSent(false); setError(""); }}><ArrowLeft size={15} />Back to sign in</button>
      </form>}
      {(mode === "signin" || mode === "signup") && <>
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          {mode === "signup" && <label><span>Full name</span><input name="fullName" autoComplete="name" minLength={3} maxLength={80} required placeholder="Your full name" /></label>}
          <label><span>School email</span><input name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
            required placeholder={emailPlaceholder} value={mode === "signup" ? signupEmail : undefined}
            onChange={(event) => { if (mode === "signup") setSignupEmail(event.target.value); }} /></label>
          {mode === "signup" && (isDlcSignup
            ? <p className="auth-reason">Your matric number comes from your verified DLC email.</p>
            : <label><span>Matric or staff number</span><input name="matricNumber" autoCapitalize="characters"
                minLength={4} maxLength={30} required placeholder="Your matric or staff number" /></label>)}
          <label><span>Password</span><input name="password" type={showPassword ? "text" : "password"} autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={mode === "signup" ? 8 : 1} maxLength={128} required placeholder={mode === "signup" ? "At least 8 characters" : "Your password"} /></label>
          <div className="auth-password-tools">
            <button type="button" aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? "Hide password" : "Show password"}</button>
            {mode === "signin" && !appealing && <button type="button" onClick={() => { setMode("reset"); setResetCodeSent(false); setShowPassword(false); setError(""); }}>Forgot password?</button>}
          </div>
          {mode === "signin" && appealing && <label><span id="appeal-label">Reason for appeal</span>
            <select required name="basis" aria-labelledby="appeal-label" aria-describedby="appeal-hint" defaultValue=""><option disabled value="">Choose a reason</option>
              {Object.entries(appealReasons).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <small id="appeal-hint">Your password confirms your identity. Reviewers cannot see it.</small>
          </label>}
          {notice && <p className="auth-notice" role="status">{notice}</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button type="submit" className="primary-app-button" disabled={loading || connection.waiting}>{loading ? "Please wait…" : mode === "signin" ? appealing ? "Submit appeal" : "Sign in" : "Create account"}<ArrowRight size={17} /></button>
          <button type="button" className="back-to-options" disabled={loading} onClick={() => { setMode("options"); setError(""); setAppealing(false); setShowPassword(false); setNotice(""); }}><ArrowLeft size={15} />Other sign-in options</button>
          {mode === "signup" && <p className="auth-terms">By continuing, you agree to the CampusFind safety and privacy rules.</p>}
        </form>
      </>}
    </section>
  </div>;
}
