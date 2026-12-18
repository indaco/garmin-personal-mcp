# Open a public address with Cloudflare Tunnel

Use this page in place of [Tailscale Funnel](tailscale-funnel.md) if your domain is on Cloudflare. You do
not open a port on your router.

Status: not tested. The steps come from the
[Cloudflare documentation](https://developers.cloudflare.com/tunnel/get-started/) on 16 December 2026.

**Caution:** The encryption ends at Cloudflare. Thus Cloudflare can read your password, your tokens and
your health data. With Tailscale Funnel, only your machine can read them.

## Open the tunnel

1. In the Cloudflare dashboard, open **Networking**, then **Tunnels**. Click **Create Tunnel**.
2. Enter a name. Click **Create Tunnel**.
3. Select the operating system of the machine that runs the server. Run the commands that the page
   shows.
4. In the tunnel, open the **Routes** tab. Click **Add route**, then **Published application**.
5. Enter a hostname, for example `garmin.example.com`.
6. Set **Service URL** to `http://localhost:8788`. Click **Add route**.

**Caution:** The commands of step 3 contain a secret token. Do not share them.

## Start the server

Start the server [with Docker](docker.md) or [without Docker](native.md). Set `GARMIN_REMOTE_URL` to
your hostname. With Docker, write it to `.env` in the `remote` folder, as in step 2 of the Docker page:

```bash
echo 'GARMIN_REMOTE_URL=https://garmin.example.com' > .env
```

Without Docker, set it in the terminal of the server:

```bash
export GARMIN_REMOTE_URL=https://garmin.example.com
```

## If the assistant cannot connect

- **The error 421:** the server gets a different host name. In the settings of the route, set
  **HTTP Host Header** to your hostname.
- **No request in the log of the server:** the bot protection of Cloudflare can stop the calls of the
  assistant. In **Security Settings**, filter by **Bot traffic**. Examine **Bot Fight Mode** and
  **AI Crawler and Agent access policies**. These settings apply to the full domain.

## Close the tunnel

Stop the `cloudflared` service, or delete the route in the Cloudflare dashboard.
