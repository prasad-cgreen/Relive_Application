// One-off: fills users.mobile (the readable number) from users.mobile_encrypted, for accounts created before the
// column existed. New logins fill it by themselves.
//   npm run backfill-mobile -w backend
// Needs the DATA_ENCRYPTION_KEY the numbers were saved with: a row it cannot decrypt is left empty and counted.
// Safe to run again. Delete this script once every environment has run it.
import { production } from "./clients.js";
import { decrypt } from "../lib/crypto.js";

const users = await production.user.findMany({ where: { mobile: null, mobileEncrypted: { not: null } }, select: { id: true, mobileEncrypted: true } });
let unreadable = 0;
for (const user of users) {
  let mobile: string;
  try {
    mobile = decrypt(user.mobileEncrypted!);
  } catch {
    unreadable += 1;
    continue;
  }
  await production.user.update({ where: { id: user.id }, data: { mobile } });
}
console.log(`${users.length - unreadable} of ${users.length} users filled.${unreadable ? ` ${unreadable} could not be decrypted with this DATA_ENCRYPTION_KEY.` : ""}`);
await production.$disconnect();
