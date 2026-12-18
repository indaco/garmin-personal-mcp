# Run the server with Docker

The container accepts connections only from your computer, on port 8788. The funnel sends the public
requests to this port.

## Before you start

- Install Node.js 24 or later, pnpm, and Docker with Docker Compose.
- Start Docker.
- Open a public address with [Tailscale Funnel](tailscale-funnel.md) or
  [Cloudflare Tunnel](cloudflare-tunnel.md), and copy it. This page shows a Tailscale address.

## 1. Build the image

Run these commands from the root of the repository:

```bash
pnpm install
pnpm build
cd remote
pnpm build
docker compose build
```

Run all the subsequent commands in the `remote` folder.

## 2. Make the login password

For the first test, use an empty key file. Then the server cannot get data from Garmin.

```bash
touch /tmp/empty-key
export GARMIN_API_KEY_FILE=/tmp/empty-key
echo 'GARMIN_REMOTE_URL=https://<machine>.<tailnet>.ts.net' > .env
echo 'TZ=Europe/Rome' >> .env
docker compose run --rm garmin setup
```

Use your own time zone in place of `Europe/Rome`, because the server counts the days in it. The file `.env` keeps the address and the time zone for each later `docker compose` command, also in a new terminal. The empty key is only for this terminal. Without `TZ`, the server uses UTC, and "today" can be the wrong day. The log shows the day that the server has when it starts.

The command shows the password one time only. Save it in your password manager.

The first app can connect without more steps in the first hour after this command. For each app after that, the sign-in page shows a [command](#commands) to run.

## 3. Start the server

```bash
docker compose up -d
curl https://<machine>.<tailnet>.ts.net/health
```

The answer must be `ok`. If it is not, refer to [Problems and solutions](problems.md).

## 4. Connect an assistant

Connect [Claude](connect-claude.md) or [ChatGPT](connect-chatgpt.md). Do the sign-in test. Then go to step 5.

## 5. Use your Garmin key

In the terminal of step 2, remove the empty key first: a value in the terminal wins over `.env`. In a new terminal, skip `unset`.

```bash
unset GARMIN_API_KEY_FILE
docker compose up -d --force-recreate
```

The server now reads the key of your local server, `~/.config/garmin-mcp/api-key`.

If your key is in a different file, write its path to `.env`, then run the second command again:

```bash
echo "GARMIN_API_KEY_FILE=$HOME/path/to/api-key" >> .env
docker compose up -d --force-recreate
```

On Linux, the user with the id 1000 must be able to read this file. If `id -u` shows a different
number, do not give all users access to your key. Make a copy for the container, write its path to
`.env`, and then run the command again:

```bash
sudo install -m 600 -o 1000 ~/.config/garmin-mcp/api-key ~/.config/garmin-mcp/api-key-docker
echo "GARMIN_API_KEY_FILE=$HOME/.config/garmin-mcp/api-key-docker" >> .env
docker compose up -d --force-recreate
```

Delete this copy when you do not use the server any more.

## Commands

| Task                                             | Command                                                         |
| ------------------------------------------------ | --------------------------------------------------------------- |
| Show the log                                     | `docker compose logs -f`                                        |
| Show if the server answers                       | `docker compose ps`                                             |
| Test the setup                                   | `docker compose exec garmin node dist/main.js doctor`           |
| Allow one sign-in                                | `docker compose exec garmin node dist/main.js allow <code>`     |
| List the apps that have access, and when it ends | `docker compose exec garmin node dist/main.js clients`          |
| End the access of one app                        | `docker compose exec garmin node dist/main.js revoke <id>`      |
| End the access of all apps                       | `docker compose exec garmin node dist/main.js revoke --all`     |
| List or put back a dashboard copy                | `docker compose exec garmin node dist/main.js restore [<time>]` |
| Make a new password                              | `docker compose run --rm garmin setup --force`                  |

A new password operates immediately, and ends the access of all apps.

Docker calls the server each minute, and `docker compose ps` shows `healthy` or `unhealthy`. Docker does not restart an unhealthy server: do it with `docker compose restart`.

New sign-ins are closed by default. An app that has access continues to operate. When you connect an app, its sign-in page shows the `allow` command with a code. Run it only if you started the connection yourself. It lets in only that sign-in. A sign-in ends 10 minutes after you start the connection.

## Stop the server

1. [Close the funnel](tailscale-funnel.md#close-the-funnel).
2. Stop the container:

   ```bash
   docker compose down
   ```

**Caution:** `docker compose down -v` also deletes the password, the access of all apps and the
downloaded Garmin data.
