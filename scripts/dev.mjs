// `npm run dev`: starts API + web with a fresh login. Sessions from earlier runs are ignored by the API
// (development only, see backend/src/middleware/auth.ts). tsx-watch restarts on file edits keep this value,
// so saving a file doesn't log you out; only a new `npm run dev` does.
// @relive/shared is imported from its compiled dist/ (gitignored), so it is built once before the servers start;
// `npm run dev -w shared` then rebuilds it on every edit.
import { execSync, spawn } from "node:child_process";

execSync("npm run build -w shared", { stdio: "inherit" });

const child = spawn("npm run dev:servers", {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, RELIVE_DEV_RUN_STARTED_AT: String(Date.now()) },
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
