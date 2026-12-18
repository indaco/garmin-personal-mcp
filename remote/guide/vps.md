# Run the server on a VPS

This page uses Docker and a proxy. The proxy gets the HTTPS certificate and renews it. Only the proxy can reach the server. There is a file for each of these proxies:

| Proxy   | File                          | Select it if                              |
| ------- | ----------------------------- | ----------------------------------------- |
| Caddy   | `remote/compose.caddy.yaml`   | You have no preference: it is the simpler |
| Traefik | `remote/compose.traefik.yaml` | You know Traefik                          |

Each file starts its own proxy on the ports 80 and 443. If a different proxy uses these ports on the VPS, do not use these files without a change.

**Caution:** The provider of the VPS can get access to its disk. The disk has your Garmin key and your health data, and they are not encrypted.

## Before you start

You must have:

- A VPS with Linux, Docker and Docker Compose. Connect to it with an SSH key, not with a password.
- A domain name, for example `garmin.example.com`. Its DNS record (A or AAAA) must point to the VPS.
- A firewall that opens only the ports 80 and 443, and your SSH port.
- Node.js 24 or later, pnpm and Docker on your computer.

If you have no domain, refer to [A VPS without a domain](#a-vps-without-a-domain).

## 1. Build the image on your computer

There is no public image yet. Build it, and copy it to the VPS. Run these commands from the root of the repository:

```bash
pnpm install
pnpm build
(cd remote && pnpm build)
docker build --platform linux/amd64 -f remote/Dockerfile -t garmin-personal-mcp-remote .
```

If the VPS has an ARM processor, use `linux/arm64`.

## 2. Copy the files to the VPS

Replace `user@vps` with your SSH address. For Traefik, copy `remote/compose.traefik.yaml` in place of `remote/compose.caddy.yaml`.

```bash
ssh user@vps mkdir -m 700 garmin-remote
scp remote/compose.caddy.yaml user@vps:garmin-remote/compose.yaml
docker save garmin-personal-mcp-remote | gzip | ssh user@vps 'gunzip | docker load'
```

Only your user can open the folder `garmin-remote`. Do not change this: your key goes there.

## 3. Make the settings on the VPS

Connect to the VPS. Use your domain name in the second line. The empty `api-key` file is for the first test: the server cannot get data from Garmin.

```bash
cd garmin-remote
echo 'GARMIN_REMOTE_HOST=garmin.example.com' > .env
echo 'TZ=Europe/Rome' >> .env
touch api-key
```

Use your own time zone in place of `Europe/Rome`, because the server counts the days in it. Without `TZ`, the server uses UTC, and "today" can be the wrong day. The file [`.env.example`](../.env.example) lists all the settings.

## 4. Start the server

```bash
docker compose run --rm garmin setup
docker compose up -d
```

The first command shows the password one time only. Save it in your password manager. The first app can connect without more steps in the first hour after this command. For each app after that, the sign-in page shows a [command](docker.md#commands) to run.

On your computer, open `https://garmin.example.com/health`. The page must show `ok`. The first certificate can take one minute. If the page does not open, look at the log of the proxy. For Traefik, replace `caddy` with `traefik`:

```bash
docker compose logs caddy
```

## 5. Connect an assistant

Connect [Claude](connect-claude.md) or [ChatGPT](connect-chatgpt.md) with the address
`https://garmin.example.com/mcp`. Do the sign-in test. Then go to step 6.

## 6. Use your Garmin key

1. On your computer, copy the key:

   ```bash
   scp ~/.config/garmin-mcp/api-key user@vps:garmin-remote/api-key
   ```

2. On the VPS, let only the user of the container read the key. Then start the server again:

   ```bash
   cd garmin-remote
   sudo chown 1000 api-key
   sudo chmod 600 api-key
   docker compose up -d --force-recreate
   ```

## Update the server

1. On your computer, run `git pull`. Then do step 1 again.
2. Send the compose file and the image again, with the `scp` and `docker save` commands of step 2. The compose file names the version of the proxy.
3. On the VPS, start the new versions:

   ```bash
   cd garmin-remote
   docker compose up -d
   ```

**Security fixes of the proxy:** `docker compose pull` does not get them, because the compose file names one exact image of Caddy or Traefik. You get them only with a new compose file, so do these steps regularly.

The password, the access of the apps and the Garmin data do not change. The other commands are in the table of the [Docker page](docker.md#commands).

## Keep a copy of the server data

Use the commands of the [Docker page](docker.md#keep-a-copy-of-the-server-data) in the folder `garmin-remote` on the VPS. When you put a copy back, `docker compose down -v` also deletes the certificate of the proxy. The proxy gets a new one at the start.

## Remove the server

**Caution:** These commands delete the password, the access of all apps, the Garmin data and the key on the VPS.

```bash
cd garmin-remote
docker compose down -v
sudo rm api-key
```

If you think that a person got your key, make a new key on the Garmin site.

## A VPS without a domain

1. Install Tailscale on the VPS, and [open a funnel](tailscale-funnel.md) there.
2. Do steps 1 and 2 of this page, but copy `remote/compose.yaml` in place of the file for Caddy or Traefik.
3. On the VPS, do the [Docker page](docker.md) from step 2, in the `garmin-remote` folder. In place of its step 5, do step 6 of this page, but first write the path of the key to `.env` and remove the empty key of the Docker page from the terminal:

   ```bash
   echo 'GARMIN_API_KEY_FILE=./api-key' >> .env
   unset GARMIN_API_KEY_FILE
   ```

The firewall then opens only your SSH port.
