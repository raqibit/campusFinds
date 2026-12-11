import nodemailer from "nodemailer";
import { AppError } from "../lib/errors.js";
import { env } from "../config/env.js";

export type VerificationDelivery = "email" | "development_log";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "::1"]);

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

function buildEmailHtml(options: {
  heading: string;
  body: string;
  code: string;
  note: string;
  footer: string;
}): string {
  const { heading, body, code, note, footer } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${heading}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f7fc;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f7fc;padding:40px 0;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(16,23,42,0.10);">

          <!-- Header -->
          <tr>
            <td style="background-color:#10172a;padding:28px 32px;text-align:center;">
              <span style="font-size:28px;">🔍</span>
              <div style="margin-top:8px;color:#ffffff;font-size:22px;font-weight:700;letter-spacing:0.5px;">CampusFind</div>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:36px 40px 24px 40px;">
              <h1 style="margin:0 0 12px 0;color:#10172a;font-size:20px;font-weight:700;">${heading}</h1>
              <p style="margin:0 0 24px 0;color:#4a5568;font-size:15px;line-height:1.6;">${body}</p>

              <!-- Code box -->
              <div style="background:#f4f7fc;border-radius:10px;padding:24px 16px;text-align:center;margin-bottom:28px;">
                <span style="font-size:36px;font-weight:800;letter-spacing:8px;color:#10172a;font-family:'Courier New',Courier,monospace;">${code}</span>
              </div>

              <p style="margin:0;color:#718096;font-size:13px;line-height:1.6;">${note}</p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#f4f7fc;padding:16px 40px;text-align:center;border-top:1px solid #e2e8f0;">
              <p style="margin:0;color:#a0aec0;font-size:12px;">${footer}</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendVerificationCode(email: string, code: string, purpose: "email_verification" | "password_reset"): Promise<VerificationDelivery> {
  if (!env.SMTP_HOST || !env.EMAIL_FROM) {
    if (env.NODE_ENV === "development") {
      console.info(`[CampusFind local ${purpose} code] ${email}: ${code}`);
      return "development_log";
    }
    throw new AppError(503, "Email delivery is not configured. Please try again later.", "EMAIL_DELIVERY_UNAVAILABLE");
  }

  const transporter = emailTransport(env.SMTP_HOST);

  if (purpose === "email_verification") {
    await transporter.sendMail({
      from: env.EMAIL_FROM,
      to: email,
      subject: "University of Ibadan CampusFind — verify your school email",
      text: `University of Ibadan CampusFind – your code is ${code}. Expires in 15 minutes.`,
      html: buildEmailHtml({
        heading: "Verify your school email",
        body: "Your CampusFind verification code is:",
        code,
        note: "This code expires in 15 minutes. If you did not create a CampusFind account at the University of Ibadan, ignore this email.",
        footer: "University of Ibadan · CampusFind lost-and-found platform",
      }),
    });
  } else {
    await transporter.sendMail({
      from: env.EMAIL_FROM,
      to: email,
      subject: "University of Ibadan CampusFind — reset your password",
      text: `University of Ibadan CampusFind – your code is ${code}. Expires in 15 minutes.`,
      html: buildEmailHtml({
        heading: "Reset your password",
        body: "Your CampusFind password reset code is:",
        code,
        note: "This code expires in 15 minutes. If you did not request this, ignore this email – your account is safe.",
        footer: "University of Ibadan · CampusFind",
      }),
    });
  }

  return "email";
}
