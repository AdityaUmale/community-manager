import { createTransport } from 'nodemailer';

/** One email: a plain-text body for every client, and HTML for the ones that show it. */
export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends email for the dashboard (invites). Tests pass a fake that collects what was sent. */
export interface Mailer {
  send(email: Email): Promise<void>;
}

/**
 * Email over SMTP, so any provider works: a Gmail app password before there's a domain, then
 * Resend, Postmark or SES (all offer SMTP). `url` is like smtps://user:password@smtp.gmail.com:465.
 */
export function smtpMailer(url: string, from: string): Mailer {
  // The admin waits on the send, so a server that doesn't answer fails in seconds, not minutes.
  const transport = createTransport({ url, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 }, { from });
  return {
    async send(email) {
      await transport.sendMail({ to: email.to, subject: email.subject, text: email.text, html: email.html });
    },
  };
}
