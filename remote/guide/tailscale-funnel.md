# Open a public address with Tailscale Funnel

Claude and ChatGPT call your server from the internet. Thus the server must have a public HTTPS address on port 443. Tailscale Funnel gives you this address. The encryption ends on your computer, so Tailscale cannot read the traffic.

Run Tailscale on your computer, not in the Docker container.

## Open the funnel

1. Connect the computer to your tailnet:

   ```bash
   tailscale up
   ```

2. Open the funnel to the local port of the server:

   ```bash
   tailscale funnel --bg 8788
   ```

   The first time, Tailscale can show a link. Open the link, and approve Funnel and HTTPS.

3. Show the address:

   ```bash
   tailscale funnel status
   ```

The address is `https://<machine>.<tailnet>.ts.net`. The other pages of this guide use this example.
Replace it with your address.

A new address can be unavailable for a maximum of 10 minutes.

**Caution:** The funnel stays open after a restart of the computer. Close it after the test.

## Close the funnel

**Caution:** This command removes the full funnel configuration of this computer. If you have other funnels, read `tailscale funnel --help` first.

```bash
tailscale funnel reset
```

## Next step

Start the server [with Docker](docker.md) or [without Docker](native.md).
