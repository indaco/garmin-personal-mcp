# Run the server on other hosts

Use this page for a NAS, a home server or a container platform. We did not test a specific product.

## A home server or a NAS

If the machine has Docker Compose, do the [Docker page](docker.md) on that machine. Open the public address with [Tailscale Funnel](tailscale-funnel.md) or [Cloudflare Tunnel](cloudflare-tunnel.md), also on that machine.

If the machine has no Git, do step 1 of the Docker page on your computer. Copy `remote/compose.yaml` to a new folder on the machine, and continue there from step 2. To update the server, run `git pull` on your computer, copy the file again, and run these commands in that folder:

```bash
docker compose pull
docker compose up -d
```

## A container platform

Make sure that the platform has all these functions:

| Function                       | Why                                                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| A disk that stays, at `/state` | It keeps the password, the access and the data. The user with the id 1000 must be able to write.                                              |
| Exactly one copy, always on    | A sign-in in progress is in the memory of one copy.                                                                                           |
| HTTPS on port 443              | Claude does not connect to a different port.                                                                                                  |
| The original `Host` header     | The server refuses other host names with the error 421.                                                                                       |
| Secret settings                | They keep the Garmin key out of the image and the log.                                                                                        |
| A terminal for commands        | `setup` must run one time before the server starts. `allow` must run when you connect a second app, or an app again. Both need the same disk. |

Serverless functions do not have a disk that stays. Thus the server cannot run there.

Use these settings:

| Setting                   | Value                                                |
| ------------------------- | ---------------------------------------------------- |
| Image                     | `ghcr.io/indaco/garmin-personal-mcp-remote:latest`   |
| Port of the container     | `8788`                                               |
| Health check              | `/health`                                            |
| `GARMIN_REMOTE_URL`       | The public address, without a path                   |
| `GARMIN_PERSONAL_API_KEY` | Your Garmin key, as a secret, after the sign-in test |
| `TZ`                      | Your time zone, for example `Europe/Rome`            |

In the terminal of the container, each command starts with `remote`: for example `remote setup`, `remote allow <code>` and `remote doctor`.

**Caution:** Some platforms save the output of each command in a log. `setup` shows the password in its output. If there is such a log, do not use the platform.

**Caution:** The platform can read your Garmin key, your health data and the traffic.
