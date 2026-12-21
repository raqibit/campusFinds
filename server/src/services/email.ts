import nodemailer from "nodemailer";
import { AppError } from "../lib/errors.js";
import { env } from "../config/env.js";
import { recordDelivery } from "./delivery-metrics.js";

export type VerificationDelivery = "email" | "development_log";
type CodePurpose = "email_verification" | "password_reset";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "::1"]);
const smtpFailureCodes = new Set(["EAUTH", "ECONNECTION", "ETIMEDOUT", "ESOCKET", "EENVELOPE", "EMESSAGE", "EDNS", "ETLS"]);

export function usesLocalMailInbox() {
  return env.NODE_ENV === "development" && Boolean(env.EMAIL_FROM) && env.SMTP_PORT === 1025
    && loopbackHosts.has(env.SMTP_HOST ?? "");
}

function emailTransport(host: string) {
  return nodemailer.createTransport({
    host,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    requireTLS: !env.SMTP_SECURE && (env.NODE_ENV === "production" || !loopbackHosts.has(host)),
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    ...(env.SMTP_USER && env.SMTP_PASSWORD ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } } : {}),
  });
}

export async function verifyCampusEmail() {
  if (!env.SMTP_HOST || !env.EMAIL_FROM) throw new AppError(503, "Set SMTP_HOST and EMAIL_FROM to verify mail delivery.", "SMTP_UNCONFIGURED");
  const transport = emailTransport(env.SMTP_HOST);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

function htmlText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function accountCodeMessage(purpose: CodePurpose, code: string) {
  const heading = purpose === "email_verification" ? "Verify your school email" : "Reset your password";
  const explanation = purpose === "email_verification" ? "Enter this code to finish setting up your CampusFind account." : "Enter this code to set a new password for your CampusFind account.";
  const note = "This code expires in 15 minutes. You can ignore this email if you did not request it.";
  const campus = env.CAMPUS_NAME;
  return {
    subject: `CampusFind · ${heading}`,
    text: `CampusFind at ${campus}\n\n${explanation}\n\n${code}\n\n${note}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${htmlText(heading)}</title></head>
<body style="margin:0;background:#f7f8f5;color:#17251e;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px">
<tr><td style="background:#173b2d;color:#fff;padding:18px 24px;font-size:19px;font-weight:bold">CampusFind</td></tr>
<tr><td style="padding:24px;line-height:1.55">
<h1 style="font-size:24px;line-height:1.2;margin:0 0 12px">${htmlText(heading)}</h1>
<p>${htmlText(explanation)}</p>
<p style="background:#ecf4ef;border-radius:8px;padding:14px;text-align:center;font:bold 30px 'Courier New',monospace;letter-spacing:4px">${htmlText(code)}</p>
<p style="color:#3f5348;font-size:15px">${htmlText(note)}</p>
<p style="margin:24px 0 0;color:#3f5348;font-size:14px">CampusFind at ${htmlText(campus)}</p>
</td></tr></table></td></tr></table></body></html>`,
  };
}

export async function sendVerificationCode(email: string, code: string, purpose: CodePurpose): Promise<VerificationDelivery> {
  if (!env.SMTP_HOST || !env.EMAIL_FROM) {
    if (env.NODE_ENV === "development") {
      console.info(`[CampusFind local ${purpose} code] ${email}: ${code}`);
      return "development_log";
    }
    void recordDelivery("mailFailed");
    throw new AppError(503, "Email delivery is temporarily unavailable. Please try again shortly.", "EMAIL_DELIVERY_UNAVAILABLE");
  }

  await deliver(email, purpose, accountCodeMessage(purpose, code));
  return "email";
}

export async function sendStaffInvitation(email: string, code: string, role: "owner" | "admin" | "security") {
  const label = { owner: "project owner", admin: "administrator", security: "security officer" }[role];
  const url = env.CLIENT_ORIGIN.split(",")[0]!.trim() + "/admin";
  const subject = "CampusFind · Activate staff access";
  const instructions = "Sign in with this address. If you need an account, register with your own password and campus number first. Open Staff access and enter this code within 24 hours. You will need an authenticator app.";
  const note = "Do not share your code or password. If you did not expect this invitation, ignore it and contact your campus coordinator.";
  await deliver(email, "staff_invitation", {
    subject,
    text: [subject, env.CAMPUS_NAME, "Role · " + label, instructions, url, code, note].join("\n\n"),
    html: '<main style="max-width:520px;padding:24px;font:16px/1.5 Arial,sans-serif;color:#173b2d">' +
      '<h1>CampusFind</h1><p>' + htmlText(env.CAMPUS_NAME) + ' · ' + label + '</p><p>' + instructions +
      '</p><p style="font: bold 18px monospace;overflow-wrap:anywhere">' + htmlText(code) + '</p><p><a href="' +
      htmlText(url) + '">Open staff access</a></p><p>' + note + '</p></main>',
  });
}

async function deliver(email: string, purpose: CodePurpose | "staff_invitation", message: ReturnType<typeof accountCodeMessage>) {
  if (!env.SMTP_HOST || !env.EMAIL_FROM) {
    void recordDelivery("mailFailed");
    throw new AppError(503, "Email delivery is temporarily unavailable.", "EMAIL_DELIVERY_UNAVAILABLE");
  }
  const transport = emailTransport(env.SMTP_HOST);
  try {
    await transport.sendMail({ from: env.EMAIL_FROM, to: email, ...message });
    void recordDelivery("mailAccepted");
  } catch (issue) {
    void recordDelivery("mailFailed");
    const candidate = issue && typeof issue === "object" && "code" in issue ? issue.code : undefined;
    const failure = typeof candidate === "string" && smtpFailureCodes.has(candidate) ? candidate : "SMTP_FAILED";
    console.warn(JSON.stringify({ event: "email_delivery_failed", purpose, failure }));
    throw new AppError(503, "CampusFind could not send the code. Try again shortly.", "EMAIL_DELIVERY_UNAVAILABLE");
  } finally {
    transport.close();
  }
}
