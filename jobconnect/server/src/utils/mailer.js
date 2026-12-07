// No email provider is configured in this repo. In development the message is written to the server log
// so the password-reset flow can be exercised. Replace `sendMail` with a transactional provider for production.
import { config } from '../config.js';

export async function sendMail({ to, subject, text }) {
  if (config.isTest) return;
  console.log(`[mail:dev] to=${to} subject="${subject}"\n${text}`);
}
