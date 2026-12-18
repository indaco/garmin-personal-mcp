# Guide

The guide tells how to run the remote server and connect an assistant to it. Each page is about one
topic. For a first test, do the pages of [First test](#first-test) in their order.

## Before you start

- [How it works](how-it-works.md): a diagram of the parts, the sign-in, and what the design does not
  protect.
- [Where to run the server](hosting.md): your computer, a home server, a VPS or a platform, and who can
  read your data in each location.

## First test

1. [Tailscale Funnel](tailscale-funnel.md): open a public address, without a domain.
2. [Docker](docker.md) or [without Docker](native.md): build the server, make the password, and start
   the server.
3. [Claude](connect-claude.md): connect Claude, and do a test on the web and on a phone.

## Other public addresses and locations

- [Cloudflare Tunnel](cloudflare-tunnel.md): use your own domain on Cloudflare.
- [VPS](vps.md): run the server on a VPS with Docker, your own domain, and Caddy or Traefik.
- [Other hosts](other-hosts.md): a NAS, a home server or a container platform.

## Other assistants

- [ChatGPT](connect-chatgpt.md): connect ChatGPT on the web, and the plans that permit it.

## Help

- [Problems and solutions](problems.md): the log, the error codes, and the common problems.
