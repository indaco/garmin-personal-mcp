# Run the server with Docker

The container accepts connections only from your computer, on port 8788. The funnel sends the public
requests to this port.

## Before you start

- Install Git, and Docker with Docker Compose.
- Start Docker.
- Open a public address with [Tailscale Funnel](tailscale-funnel.md) or
  [Cloudflare Tunnel](cloudflare-tunnel.md), and copy it. This page shows a Tailscale address.

## 1. Get the files

```bash
git clone https://github.com/indaco/garmin-personal-mcp.git
cd garmin-personal-mcp/remote
```

Run all the subsequent commands in this `remote` folder. Docker downloads the image of the server in step 2.

## 2. Make the login password

For the first test, use an empty key file. Then the server cannot get data from Garmin.

```bash
touch /tmp/empty-key
export GARMIN_API_KEY_FILE=/tmp/empty-key
echo 'GARMIN_REMOTE_URL=https://<machine>.<tailnet>.ts.net' > .env
echo 'TZ=Europe/Rome' >> .env
docker compose run --rm garmin setup
```

Use your own time zone in place of `Europe/Rome`, because the server counts the days in it. The file `.env` keeps the address and the time zone for each later `docker compose` command, also in a new terminal. The empty key is only for this terminal. Without `TZ`, the server uses UTC, and "today" can be the wrong day. The log shows the day that the server has when it starts. The file [`.env.example`](../.env.example) lists all the settings.

The command shows the password one time only. Save it in your password manager.

The first app can connect without more steps in the first hour after this command. For each app after that, the sign-in page shows a [command](#commands) to run.

## 3. Start the server

```bash
docker compose up -d
curl https://<machine>.<tailnet>.ts.net/health
```

The answer must be `ok`. If it is not, refer to [Problems and solutions](problems.md).

## 4. Connect an assistant

Connect [Claude](connect-claude.md) or [ChatGPT](connect-chatgpt.md). Do the sign-in test. To add the other one later, follow [Connect a second assistant](second-assistant.md). Then go to step 5.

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

| Task                                             | Command                                              |
| ------------------------------------------------ | ---------------------------------------------------- |
| Show the log                                     | `docker compose logs -f`                             |
| Show if the server answers                       | `docker compose ps`                                  |
| Test the setup                                   | `docker compose exec garmin remote doctor`           |
| Allow one sign-in                                | `docker compose exec garmin remote allow <code>`     |
| List the apps that have access, and when it ends | `docker compose exec garmin remote clients`          |
| List the last sign-ins and wrong passwords       | `docker compose exec garmin remote activity`         |
| End the access of one app                        | `docker compose exec garmin remote revoke <id>`      |
| End the access of all apps                       | `docker compose exec garmin remote revoke --all`     |
| List or put back a dashboard copy                | `docker compose exec garmin remote restore [<time>]` |
| Make a new password                              | `docker compose run --rm garmin setup --force`       |
| Show the version                                 | `docker compose exec garmin remote version`          |
| Show all commands                                | `docker compose exec garmin remote help`             |

A new password operates immediately, and ends the access of all apps. Then start the server again with `docker compose restart`: `setup --force` also makes new keys for the sign-in, and the server reads them only at its start.

Docker calls the server each minute, and `docker compose ps` shows `healthy` or `unhealthy`. Docker does not restart an unhealthy server: do it with `docker compose restart`.

The log has one line for each tool that the assistant calls, for example `claude.ai called getSleep: ok, 1.2 s`. It has the app, the tool, the result and the time. It never has your question, the arguments, your Garmin data or the reason of a failure: the assistant shows the reason in the chat. To stop these lines, set `GARMIN_REMOTE_LOG_CALLS=false` in `.env`, and run `docker compose up -d`. The lines about the start and the sign-ins stay.

`activity` keeps the last 50 events of each kind, also after an update. The times are in UTC. A new connection usually shows "sign-in not allowed yet" first: that is normal when you started it yourself. If you did not, do not run the `allow` command. "A code or token came twice" can be a network error, or a copy in wrong hands: connect the app again. An access that ends by its time limit is not in the list.

New sign-ins are closed by default. An app that has access continues to operate. When you connect an app, its sign-in page shows the `allow` command with a code. Run it only if you started the connection yourself. It lets in only that sign-in. A sign-in ends 10 minutes after you start the connection.

## Update the server

Run these commands in the `remote` folder:

```bash
git pull
docker compose pull
docker compose up -d
```

The server stops only for the last command. The password, the access of the apps and the Garmin data do not change.

To stay on one version, write its image to `.env`. To get a later version, change this line first:

```bash
echo 'GARMIN_REMOTE_IMAGE=ghcr.io/indaco/garmin-personal-mcp-remote:0.19.0' >> .env
```

## Keep a copy of the server data

The volume of the container holds the password, the access of the apps, the dashboard and the downloaded Garmin data. Your Garmin key and the file `.env` are not in it.

To make a copy, stop the server first:

```bash
docker compose stop
(umask 077; docker run --rm --volumes-from "$(docker compose ps -aq garmin)" busybox:1@sha256:850f8d5ddea5167d5818f023fbbf809d9dcffc9d3c844e597e26b27b401ab7d5 tar -cz -C /state . > ~/garmin-remote-backup.tar.gz.new && mv -f ~/garmin-remote-backup.tar.gz.new ~/garmin-remote-backup.tar.gz)
docker compose start
```

The second command puts the new copy in the place of the old one only if it is complete. Only your user can read the copy. It is not encrypted, and it contains your health data: keep it in a safe location.

To put the copy back, run the command below.

**Caution:** This command deletes the password, the access and the data that the server has now. It first tests that the copy is complete: if it is not, nothing changes.

```bash
gzip -t ~/garmin-remote-backup.tar.gz &&
  docker compose down -v &&
  docker compose create &&
  docker run --rm -i --volumes-from "$(docker compose ps -aq garmin)" busybox:1@sha256:850f8d5ddea5167d5818f023fbbf809d9dcffc9d3c844e597e26b27b401ab7d5 tar -xz -C /state < ~/garmin-remote-backup.tar.gz &&
  docker compose up -d
```

The password and the access are then those of the day of the copy:

- An app that you removed after that day can have access again. Run `clients`, and end each access that you do not want.
- An app that used the server after that day can ask you to connect it again.

Do not use `docker compose cp` for this: the files then have the wrong owner, and the server does not start.

## Move the server to a different machine

1. [Make a copy](#keep-a-copy-of-the-server-data) on the old machine. Then [stop the server](#stop-the-server) there.
2. On the new machine, open a public address, and do [step 1](#1-get-the-files) of this page.
3. Copy the file `.env` to the `remote` folder of the new machine. Copy your Garmin key and the copy of the data too.
4. In `.env`, write the public address of the new machine as `GARMIN_REMOTE_URL`. If `GARMIN_API_KEY_FILE` is there, make sure that its path is correct on the new machine.
5. Put the copy back with the command above.

A Tailscale address contains the name of the machine, so the address usually changes. Then each app loses its access, because an access is only for one address. Remove the server from each app, and add it again with the new address. The password stays the same. To end the old access, run `revoke --all` before you connect the apps.

If the address stays the same, for example with your own domain, the apps continue without a new sign-in.

## Stop the server

1. [Close the funnel](tailscale-funnel.md#close-the-funnel).
2. Stop the container:

   ```bash
   docker compose down
   ```

**Caution:** `docker compose down -v` also deletes the password, the access of all apps and the
downloaded Garmin data.
