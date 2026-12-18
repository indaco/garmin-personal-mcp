import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import main from "@indaco/garmin-personal-mcp/package.json" with { type: "json" };
import { createRemoteHandler } from "@indaco/garmin-personal-mcp/remote";
import { createApp, publicOrigin } from "./app.ts";
import { clock } from "./clock.ts";
import { copies, restore } from "./copies.ts";
import { doctor } from "./doctor.ts";
import { guardOutput } from "./log.ts";
import {
  allowFirst,
  allowSignIn,
  closeOthers,
  closeSignIn,
  isSignInOpen,
  readSecrets,
  setup,
  stateDir,
  WINDOW,
} from "./state.ts";
import { emptyAccess, isDamaged, Store } from "./store.ts";

const HELP = `Usage: node dist/main.js <command>
       remote <command>           in the Docker container

  setup [--force]       make the login password (shown one time), and allow one sign-in in 1 hour
  serve                 start the server
  allow <code>          allow one sign-in for 10 minutes; its page shows the code
  clients               list the apps that have access, and when it ends
  activity              list the last sign-ins, wrong passwords and ends of access
  revoke <id>|--all     end the access of one app or of all
  doctor                test the login, the address, the key, the folders and the access
  restore [<time>]      list the copies of the dashboard, or put one back
  version, -v           show the version
  help, -h              show this text

Environment:
  GARMIN_REMOTE_URL         the public address, https://<host> (required by serve)
  GARMIN_REMOTE_PORT        the local port, default 8788
  GARMIN_REMOTE_LISTEN      the local address, default 127.0.0.1 (0.0.0.0 only in a container)
  GARMIN_REMOTE_STATE_DIR   passwords and access, default ~/.config/garmin-mcp-remote
  GARMIN_REMOTE_CLIENTS     more client documents to accept, separated by commas
  GARMIN_REMOTE_LOG_CALLS   false: no log line for each tool call
  TZ                        the time zone of the days, such as Europe/Rome
  GARMIN_PERSONAL_API_KEY, GARMIN_API_KEY_FILE, GARMIN_DATA_DIR   as for garmin-personal-mcp`;

const env = process.env;
const dir = stateDir(env);
// the data folder of `serve`, and of `restore`; a folder of its own: the remote server must not touch the data of the local server
const dataDir = env.GARMIN_DATA_DIR
  ? resolve(env.GARMIN_DATA_DIR.replace(/^~(?=$|[\\/])/, homedir()))
  : join(dir, "data");
const print = process.stderr.write.bind(process.stderr); // "serve" replaces `write`
const log = (line: string) => print(`${new Date().toISOString()} ${line}\n`);

function withStore<T>(use: (store: Store) => T): T {
  readSecrets(dir); // a clear message before "setup"
  const store = new Store(dir);
  try {
    return use(store);
  } finally {
    store.close();
  }
}

function endAll(): void {
  if (!existsSync(join(dir, "access.db"))) return;
  try {
    withStore((s) => s.revoke("--all"));
  } catch (e) {
    if (!isDamaged(e)) throw e;
    emptyAccess(dir);
  }
}

function serve(): void {
  if (!env.GARMIN_REMOTE_URL) throw new Error("Set GARMIN_REMOTE_URL to https://<host>");
  const secrets = () => readSecrets(dir);
  secrets(); // stops here when there is no login yet
  const store = new Store(dir);
  const garmin = createRemoteHandler({ dataDir });
  const logCalls = !/^(false|off|no|0)$/i.test(env.GARMIN_REMOTE_LOG_CALLS ?? "");
  const server = createApp({
    publicUrl: env.GARMIN_REMOTE_URL,
    secrets,
    signInOpen: (code) => isSignInOpen(dir, code),
    closeOthers: (code) => closeOthers(dir, code),
    store,
    mcp: logCalls ? garmin.fetch : (request) => garmin.fetch(request),
    clients: (env.GARMIN_REMOTE_CLIENTS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    log,
  });
  const port = Number(env.GARMIN_REMOTE_PORT || 8788);
  const listen = env.GARMIN_REMOTE_LISTEN || "127.0.0.1";
  server.once("error", (e) => {
    log(e.message); // such as a port that another program uses
    process.exit(1);
  });
  const address = publicOrigin(env.GARMIN_REMOTE_URL);
  server.listen(port, listen, () => {
    log(`listening on ${listen}:${port}. Add ${address}/mcp to your assistant`);
    log(clock(env.TZ));
  });
  guardOutput(log); // after "listen", which throws when the port is not valid
  const stop = () => {
    void garmin.close();
    server.close(() => store.close());
    server.closeAllConnections();
    // a sync with Garmin can go on for minutes: a new start must not share the folder with it
    setTimeout(() => process.exit(), 5000).unref();
  };
  process.once("SIGINT", stop).once("SIGTERM", stop);
}

const args = process.argv.slice(2);
// "setup --help" must show the help, and not make a password
const command = args.some((a) => a === "-h" || a === "--help") ? "help" : args[0];
const arg = args[1];
try {
  if (command === "setup") {
    const password = setup(dir, arg === "--force");
    // first the password: the old one is gone, also when the next step fails
    console.log(
      `Login password, shown only now. Save it in your password manager:\n\n  ${password}\n\n` +
        "Connect your first app in the next hour. For each app after it, the sign-in page shows a command to run.",
    );
    // a new password ends every access that the old one gave
    try {
      endAll();
      allowFirst(dir);
    } catch (e) {
      const message =
        'The apps can still have access: run "revoke --all". The first app needs a command too.';
      throw new Error(message, { cause: e });
    }
  } else if (command === "serve") serve();
  else if (command === "allow") {
    readSecrets(dir); // a clear message before "setup"
    const code = (arg ?? "").toLowerCase();
    if (!/^[0-9a-f]{8}$/.test(code)) throw new Error("Give the code that the sign-in page shows");
    allowSignIn(dir, code);
    console.log(
      `This sign-in is allowed, for at most ${WINDOW} minutes. Go back to its page and continue.`,
    );
  } else if (command === "clients") {
    const list = withStore((s) => s.access());
    if (list.length === 0) console.log("No app has access.");
    else console.table(list);
  } else if (command === "activity") {
    const list = withStore((s) => s.activity());
    if (list.length === 0) console.log("No activity yet.");
    else console.table(list);
  } else if (command === "revoke") {
    const ended = withStore((s) => {
      const before = s.revoke(arg ?? ""); // also refuses a wrong id, before anything changes
      closeSignIn(dir); // the password that gave this access must not give it again
      return before + s.revoke(arg ?? ""); // a sign-in that ended between the two
    });
    if (ended === 0 && arg !== "--all") {
      throw new Error('No app has this id: run "clients" for the list.');
    }
    console.log(`Ended the access of ${ended} app(s).`);
  } else if (command === "doctor") {
    // it also runs before "setup" and while the server runs, and it changes nothing
    const garmin = createRemoteHandler({ dataDir });
    try {
      const { lines, code } = await doctor({
        dir,
        dataDir,
        url: env.GARMIN_REMOTE_URL,
        testKey: garmin.testKey,
        fetch,
        tz: env.TZ,
        // a pipe and a file have no hasColors; in a terminal it is false with NO_COLOR
        colors: process.stdout.hasColors?.(),
      });
      console.log(lines.join("\n"));
      process.exitCode = code;
    } finally {
      await garmin.close();
    }
  } else if (command === "restore") {
    const times = copies(dataDir);
    if (arg === undefined) {
      console.log(times.length === 0 ? "No copy of the dashboard." : times.join("\n"));
    } else {
      if (!times.includes(arg)) {
        throw new Error('No copy has this time: run "restore" for the list.');
      }
      const kept = restore(dataDir, arg);
      console.log(
        `The dashboard is the copy of ${arg}.` +
          (kept ? ` The page from before is the copy of ${kept}: restore it to undo this.` : ""),
      );
    }
  } else if (["version", "-v", "--version"].includes(command)) {
    // the two packages have one version
    console.log(`${main.version}-preview`);
  } else {
    console.log(HELP);
    process.exitCode = ["help", undefined].includes(command) ? 0 : 2;
  }
} catch (e) {
  const { cause } = e as Error;
  const message = isDamaged(e)
    ? `${join(dir, "access.db")} is damaged: put a copy of the state folder back, or run "setup --force", ` +
      "which makes a new password and ends the access of all apps."
    : (e as Error).message;
  console.error(cause instanceof Error ? `${message} (${cause.message})` : message);
  process.exitCode = 1;
}
