/**
 * The outside services the app uses, behind the small interfaces its concepts declare. Production plugs in
 * real ones in src/server/main.ts; tests and dev use these.
 */
import type { Mailer } from "./concepts/notification";

/** Remembers what it sent, once per key, like a real provider with idempotency keys. */
export function fakeMailer() {
  const sent: { to: string; text: string; key: string }[] = [];
  const mailer: Mailer & { sent: typeof sent } = {
    sent,
    async send(message) {
      if (!sent.some((m) => m.key === message.key)) sent.push(message);
    },
  };
  return mailer;
}

/** Prints emails instead of sending them. Replace with your provider (Postmark, SES, …) in production. */
export const consoleMailer: Mailer = {
  async send({ to, text }) {
    console.log(`[mail] to ${to}: ${text}`);
  },
};
