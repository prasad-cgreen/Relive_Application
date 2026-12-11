import { app } from "./app.js";
import { env } from "./config/env.js";
import { sender, transport } from "./services/lead-email.js";

const server = app.listen(env.PORT, env.HOST, () => {
  console.log(`Relive API listening on http://${env.HOST}:${env.PORT}`);
});
// Emails are sent after replying, so a bad SMTP login would otherwise only show up as *_EMAIL_FAILED audit rows.
if (!transport) console.warn("SMTP_URL is not set: lead and new-customer emails are not sent");
else transport.verify().then(
  () => console.log(`SMTP login OK: emails go from ${sender} to ${env.LEADS_EMAIL}`),
  (error: unknown) => console.error(`SMTP login failed, lead and new-customer emails will not send: ${error instanceof Error ? error.message : error}`),
);

function shutdown() {
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
