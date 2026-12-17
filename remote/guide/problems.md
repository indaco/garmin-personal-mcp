# Problems and solutions

First, look at the log of the server. It tells why a sign-in failed. It contains no password and no token.

- With Docker: `docker compose logs --tail 20`
- Without Docker: look at the terminal of the server.

| Problem                                              | Cause and solution                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health` does not answer on the public address      | The address is new: wait 10 minutes. Then examine `tailscale funnel status`.                                                                                                                                                                                                                                        |
| `/health` does not answer on `http://localhost:8788` | The server does not run. Look at the log.                                                                                                                                                                                                                                                                           |
| `/mcp` gives the error 421                           | `GARMIN_REMOTE_URL` is not the address of the funnel. Correct it, without a path and without a port. Then start the server again.                                                                                                                                                                                   |
| `/mcp` gives the error 401 in a browser              | This is correct. The app must sign in first.                                                                                                                                                                                                                                                                        |
| The sign-in page gives the error 429                 | There were more than 10 password attempts in one minute, or too many requests. Wait one minute.                                                                                                                                                                                                                     |
| "New sign-ins are closed"                            | If you started the connection yourself, run the command of the page on your server, and load the page again. If not, close the page.                                                                                                                                                                                |
| "Give the code that the sign-in page shows"          | The `allow` command needs the code of 8 characters from the sign-in page. Copy the command from the page.                                                                                                                                                                                                           |
| "The password is not correct"                        | The Docker server and the native server have different passwords. Use the correct one, or make a new one with `setup --force`.                                                                                                                                                                                      |
| "This did not work"                                  | The sign-in is older than 10 minutes, or it started in a different browser. Start again from the assistant.                                                                                                                                                                                                         |
| The log shows "refused an unknown client"            | The server accepts only Claude and ChatGPT. To accept a different app, add the address of its client document to `GARMIN_REMOTE_CLIENTS`.                                                                                                                                                                           |
| "API key file is empty"                              | The server uses the empty key file. Do step 5 of the [Docker](docker.md) or [native](native.md) page.                                                                                                                                                                                                               |
| The port 8788 is in use                              | Do not run the Docker server and the native server at the same time. To use a different port with Docker, change the second number of `ports` in `compose.yaml`, for example to `127.0.0.1:8789:8788`. Without Docker, refer to [Settings](native.md#settings). In both cases, use the new port for the tunnel too. |
| The assistant or the dashboard shows the wrong day   | The container has no time zone. Set `TZ` and start the server again. To check it, run `docker compose exec garmin node -p 'new Date().toString()'`.                                                                                                                                                                 |
| The assistant does not find a prompt or a tool       | The server does not have the prompts `dashboard-setup` and `dashboard-widget`, custom widgets, the automatic update and `downloadActivityFit`. Use the local server for them.                                                                                                                                       |

## Get an older dashboard back

Before each change, the server copies the dashboard to `garmin-dashboard.html.<time>.bak`. The time is in UTC. The copies of the last 10 changes stay, and the first copy of each of the last 7 days with a change. The assistant cannot restore a copy: do it on the machine of the server.

With Docker, list the copies, then put one back. Use its name in place of `<time>`:

```bash
docker compose exec garmin node -p 'fs.readdirSync("/state/data").join("\n")'
docker compose exec garmin node -e 'fs.copyFileSync("/state/data/garmin-dashboard.html.<time>.bak", "/state/data/garmin-dashboard.html")'
```

Without Docker, the files are in `~/.config/garmin-mcp-remote/data`:

```bash
cd ~/.config/garmin-mcp-remote/data
ls
cp garmin-dashboard.html.<time>.bak garmin-dashboard.html
```
