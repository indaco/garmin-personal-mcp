# Run the server without Docker

## Before you start

- Use Linux or macOS. CI tests the server on Linux. On macOS the tests were run by hand, on macOS 26.7.3
  with Node.js 24.11.1. Windows is not tested: use [Docker](docker.md) there.
- Install Node.js 24 or later, and pnpm.
- Open a public address with [Tailscale Funnel](tailscale-funnel.md) or
  [Cloudflare Tunnel](cloudflare-tunnel.md), and copy it. This page shows a Tailscale address.

## 1. Build the server

Run these commands from the root of the repository:

```bash
pnpm install
pnpm build
cd remote
pnpm build
```

Run all the subsequent commands in the `remote` folder.

## 2. Make the login password

```bash
node dist/main.js setup
```

The command shows the password one time only. Save it in your password manager.

The first app can connect without more steps in the first hour after this command. For each app after that, the sign-in page shows a [command](#commands) to run.

## 3. Start the server

For the first test, use an empty key file. Then the server cannot get data from Garmin. Make sure that `GARMIN_PERSONAL_API_KEY` is not set, because the server uses it before the file.

**Caution:** Make sure that `GARMIN_DATA_DIR` is not set. If it has the folder of your local server, the apps that have access can change your local dashboard.

```bash
export GARMIN_REMOTE_URL=https://<machine>.<tailnet>.ts.net
GARMIN_API_KEY_FILE=/dev/null pnpm start
```

Open `https://<machine>.<tailnet>.ts.net/health` in a browser. The page must show `ok`. If it does not, refer to [Problems and solutions](problems.md).

## 4. Connect an assistant

Connect [Claude](connect-claude.md) or [ChatGPT](connect-chatgpt.md). Do the sign-in test. Then go to step 5.

## 5. Use your Garmin key

1. Push Ctrl+C to stop the server.
2. Start the server again in the same terminal:

   ```bash
   pnpm start
   ```

The server now reads the key of your local server, `~/.config/garmin-mcp/api-key`. It keeps its data in `~/.config/garmin-mcp-remote/data`. It does not change the data of your local server.

## Commands

| Task                                             | Command                              |
| ------------------------------------------------ | ------------------------------------ |
| Test the setup                                   | `node dist/main.js doctor`           |
| Allow one sign-in                                | `node dist/main.js allow <code>`     |
| List the apps that have access, and when it ends | `node dist/main.js clients`          |
| End the access of one app                        | `node dist/main.js revoke <id>`      |
| End the access of all apps                       | `node dist/main.js revoke --all`     |
| List or put back a dashboard copy                | `node dist/main.js restore [<time>]` |
| Make a new password                              | `node dist/main.js setup --force`    |

A new password operates immediately, and ends the access of all apps.

New sign-ins are closed by default. An app that has access continues to operate. When you connect an app, its sign-in page shows the `allow` command with a code. Run it only if you started the connection yourself. It lets in only that sign-in. A sign-in ends 10 minutes after you start the connection.

## Settings

Set these environment variables before you start the server. `doctor` and `restore` need the same variables as the server. The other commands need only `GARMIN_REMOTE_STATE_DIR`.

| Variable                  | Value                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `GARMIN_REMOTE_URL`       | The public address, `https://<host>`. It is necessary.                              |
| `GARMIN_REMOTE_PORT`      | The local port. The default is 8788. Use the same port for the tunnel.              |
| `GARMIN_REMOTE_LISTEN`    | The local address. The default is `127.0.0.1`. Use `0.0.0.0` only in a container.   |
| `GARMIN_REMOTE_STATE_DIR` | The folder of the login and the data. The default is `~/.config/garmin-mcp-remote`. |
| `GARMIN_REMOTE_CLIENTS`   | The client documents of more apps, with a comma between them.                       |
| `TZ`                      | The time zone of the days, such as `Europe/Rome`. The default is the system zone.   |

## Stop the server

1. [Close the funnel](tailscale-funnel.md#close-the-funnel).
2. Push Ctrl+C in the terminal of the server.
