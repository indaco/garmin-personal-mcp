# Where to run the server

Claude and ChatGPT call the server from the internet. The server must always run, and it must have a
public HTTPS address on port 443.

## Select a location

| Location                       | Advantages                                       | Disadvantages                                                     | Guide                                         |
| ------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------- | --------------------------------------------- |
| Your computer                  | Your Garmin key and data stay with you           | The server stops when the computer sleeps                         | [Docker](docker.md) or [no Docker](native.md) |
| A home server or a NAS         | The server always runs, and your data stays home | You maintain the machine                                          | [Docker](docker.md), on that machine          |
| A virtual private server (VPS) | The server always runs, with your own domain     | You maintain the machine. The provider can get access to the disk | [VPS](vps.md)                                 |
| A container platform           | You do not maintain a machine                    | The platform can read your key, your data and the traffic         | [Other hosts](other-hosts.md)                 |

For the first test, use your computer. For daily use, we recommend a home server.

## Select a public address

| Method                                    | Domain necessary   | Open ports | Who can read the traffic    |
| ----------------------------------------- | ------------------ | ---------- | --------------------------- |
| [Tailscale Funnel](tailscale-funnel.md)   | No                 | None       | Only your machine           |
| [Cloudflare Tunnel](cloudflare-tunnel.md) | Yes, on Cloudflare | None       | Your machine and Cloudflare |
| [Caddy or Traefik on a VPS](vps.md)       | Yes                | 80 and 443 | Only your machine           |

The assistant (Claude or ChatGPT) receives the answers of the server with each method.

## Rules for each location

- Run one server for each person. Do not share the password.
- Run only one copy of the server at a time.
- Install the security updates of the operating system. Update the server too: the [Docker](docker.md#update-the-server),
  [native](native.md#update-the-server) and [VPS](vps.md#update-the-server) pages tell how.
- Encrypt the disk, for example with FileVault on a Mac or LUKS on Linux. The server does not encrypt your
  health data or your Garmin key.
- Do not open port 8788 to the internet. It has no encryption.
- Do the first sign-in with an empty key file.
