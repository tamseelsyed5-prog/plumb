import type { Env } from '../env.ts';
import { logger } from './log.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export interface Mailer {
  /** False when mail is only written to the log. */
  readonly delivers: boolean;
  send(mail: Mail): Promise<void>;
}

export async function createMailer(env: Env): Promise<Mailer> {
  if (!env.SMTP_URL)
    return {
      delivers: false,
      send: async (m) => logger.info(`Mail to ${m.to}: ${m.subject}\n${m.text}`),
    };
  const { createTransport } = await import('nodemailer');
  const transport = createTransport(env.SMTP_URL) as {
    sendMail(m: Mail & { from: string }): Promise<unknown>;
  };
  return {
    delivers: true,
    send: async (m) => {
      await transport.sendMail({ ...m, from: env.MAIL_FROM });
    },
  };
}
