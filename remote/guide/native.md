# Run the server without Docker

## Before you start

- Use Linux or macOS. CI tests the server on Linux. On macOS the tests were run by hand, on macOS 26.7.3
  with Node.js 24.11.1. Windows is not tested: use [Docker](docker.md) there.
- Install Git, Node.js 24 or later, and pnpm.
- Open a public address with [Tailscale Funnel](tailscale-funnel.md) or
  [Cloudflare Tunnel](cloudflare-tunnel.md), and copy it. This page shows a Tailscale address.

## 1. Get the files and build the server

```bash
git clone https://github.com/indaco/garmin-personal-mcp.git
cd garmin-personal-mcp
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

Connect [Claude](connect-claude.md) or [ChatGPT](connect-chatgpt.md). Do the sign-in test. To add the other one later, follow [Connect a second assistant](second-assistant.md). Then go to step 5.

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
| List the last sign-ins and wrong passwords       | `node dist/main.js activity`         |
| End the access of one app                        | `node dist/main.js revoke <id>`      |
| End the access of all apps                       | `node dist/main.js revoke --all`     |
| List or put back a dashboard copy                | `node dist/main.js restore [<time>]` |
| Make a new password                              | `node dist/main.js setup --force`    |
| Show the version                                 | `node dist/main.js version`          |
| Show all commands                                | `node dist/main.js help`             |

A new password operates immediately, and ends the access of all apps. Then stop the server and start it again: `setup --force` also makes new keys for the sign-in, and the server reads them only at its start.

The log has one line for each tool that the assistant calls, for example `claude.ai called getSleep: ok, 1.2 s`. It has the app, the tool, the result and the time. It never has your question, the arguments, your Garmin data or the reason of a failure: the assistant shows the reason in the chat. To stop these lines, set `GARMIN_REMOTE_LOG_CALLS=false`, and start the server again. The lines about the start and the sign-ins stay.

`activity` keeps the last 50 events of each kind, also after an update. The times are in UTC. A new connection usually shows "sign-in not allowed yet" first: that is normal when you started it yourself. If you did not, do not run the `allow` command. "A code or token came twice" can be a network error, or a copy in wrong hands: connect the app again. An access that ends by its time limit is not in the list.

New sign-ins are closed by default. An app that has access continues to operate. When you connect an app, its sign-in page shows the `allow` command with a code. Run it only if you started the connection yourself. It lets in only that sign-in. A sign-in ends 10 minutes after you start the connection.

## Settings

Set these environment variables before you start the server. `doctor` and `restore` need the same variables as the server. The other commands need only `GARMIN_REMOTE_STATE_DIR`.

| Variable                  | Value                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GARMIN_REMOTE_URL`       | The public address, `https://<host>`. It is necessary.                                                                                                       |
| `GARMIN_REMOTE_PORT`      | The local port. The default is 8788. Use the same port for the tunnel.                                                                                       |
| `GARMIN_REMOTE_LISTEN`    | The local address. The default is `127.0.0.1`. Use `0.0.0.0` only in a container.                                                                            |
| `GARMIN_REMOTE_STATE_DIR` | The folder of the login and the data. The default is `~/.config/garmin-mcp-remote`.                                                                          |
| `GARMIN_REMOTE_CLIENTS`   | The client documents of more apps, with a comma between them.                                                                                                |
| `GARMIN_REMOTE_LOG_CALLS` | `false` stops the log line of each tool call.                                                                                                                |
| `TZ`                      | The time zone of the days, such as `Europe/Rome`. The default is the system zone.                                                                            |
| `GARMIN_DATA_DIR`         | The folder of the Garmin data and the dashboard. The default is `data` in the folder of `GARMIN_REMOTE_STATE_DIR`. It is not the folder of the local server. |
| `GARMIN_API_KEY_FILE`     | A file with your Garmin API key. The default is `~/.config/garmin-mcp/api-key`.                                                                              |

You can also keep the settings in a file. Copy [`.env.example`](../.env.example) to `.env`, and write your values in it. Then give the file to each command:

```bash
node --env-file=.env dist/main.js serve
```

## Update the server

1. Push Ctrl+C in the terminal of the server.
2. Run these commands from the root of the repository, with the [settings](#settings) of the server:

   ```bash
   git pull
   pnpm install
   pnpm build
   cd remote
   pnpm build
   pnpm start
   ```

The password, the access of the apps and the Garmin data do not change.

## Keep a copy of the server data

The folder `~/.config/garmin-mcp-remote` holds the password, the access of the apps, the dashboard and the downloaded Garmin data. If you set `GARMIN_REMOTE_STATE_DIR` or `GARMIN_DATA_DIR`, copy those folders.

Stop the server. Then make the copy:

```bash
(umask 077; tar -czf ~/garmin-remote-backup.tar.gz.new -C ~/.config garmin-mcp-remote && mv -f ~/garmin-remote-backup.tar.gz.new ~/garmin-remote-backup.tar.gz)
```

The command puts the new copy in the place of the old one only if it is complete. Only your user can read the copy. It is not encrypted, and it contains your health data: keep it in a safe location.

To put the copy back, stop the server. The first command keeps the current folder under a different name:

```bash
mv ~/.config/garmin-mcp-remote ~/.config/garmin-mcp-remote-old-$(date +%Y%m%d-%H%M%S) &&
tar -xzf ~/garmin-remote-backup.tar.gz -C ~/.config
```

Start the server again. The password and the access are then those of the day of the copy:

- An app that you removed after that day can have access again. Run `clients`, and end each access that you do not want.
- An app that used the server after that day can ask you to connect it again.

## Stop the server

1. [Close the funnel](tailscale-funnel.md#close-the-funnel).
2. Push Ctrl+C in the terminal of the server.
