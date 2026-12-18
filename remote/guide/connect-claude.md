# Connect Claude on the web and on a phone

You add the server one time, on claude.ai. The mobile app then gets it from your account.

Status: tested with Docker and Tailscale Funnel. We connected Claude on the web,
then used it in the mobile app. The names of the buttons come from the
[Claude help center](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

## Before you start

- Start the server [with Docker](docker.md) or [without Docker](native.md).
- Get the password that `setup` showed.
- Open a terminal on the machine of the server. You can need it for the sign-in.
- On a Free plan, you can have only one custom connector.
- On a Team or Enterprise plan, an owner must add the connector for the organization.

## 1. Add the connector

1. Open [claude.ai/customize/connectors](https://claude.ai/customize/connectors).
2. Click **Add**. Then click **Add custom connector**.
3. Enter the public address of your server with `/mcp` at the end, for example
   `https://<machine>.<tailnet>.ts.net/mcp`. Click **Continue**.
4. Enter the name `Garmin Personal (remote)`. This name is different from the name of your local server.
5. Make sure that the sign-in method is **OAuth** and that the client is **Claude's OAuth client
   (CIMD)**.
6. Click **Add**.

## 2. Sign in

1. Click **Connect** on the connector. The sign-in page of your server opens.
2. If the page shows **Allow this sign-in**, make sure that it names `claude.ai`. Run the command of the page on your server. Then click **I ran the command**.
3. The page now asks for the password. Make sure that it shows `claude.ai` two times: as the app, and as the address you go back to.
   If a page shows a different name, close it.
4. Enter the password. Click **Give access**.

Is a different app connected already? Use the same password, and follow [Connect a second assistant](second-assistant.md).

The page **Allow this sign-in** comes when `setup` ran more than one hour ago, or when a different app signed in after it. A sign-in ends 10 minutes after you click **Connect**: if it ended, click **Connect** again.

## 3. Do a test on the web

1. Start a new chat.
2. Click the **+** button. Open **Connectors**, and set `Garmin Personal (remote)` to on.
3. Send each message in the table. Claude can ask for your permission before it uses a tool.

| Message                                                                                 | With the empty key file | With your Garmin key                                |
| --------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------- |
| Use Garmin Personal (remote) to get my dashboard data.                                  | `API key file is empty` | Your data                                           |
| Use Garmin Personal (remote) to show my dashboard.                                      | No test is necessary    | The dashboard shows in the chat                     |
| Use Garmin Personal (remote) to make a dashboard with only my runs, in the paper theme. | No test is necessary    | The dashboard shows in the chat, with only the runs |
| Use Garmin Personal (remote) to show my year card.                                      | No test is necessary    | The card shows in the chat                          |

The message `API key file is empty` is correct: it shows that Claude can call your server.

## 4. Do a test on your phone

1. Open the Claude app. Use the same account.
2. Start a new chat, and make sure that `Garmin Personal (remote)` is on.
3. Send the same messages.

## 5. Do a test of the access

1. Use the connector again after more than one hour. A new sign-in must not be necessary.
2. List the apps, and end the access of Claude. The commands are in the
   [Docker](docker.md#commands) and [native](native.md#commands) pages.
3. Send a message again. The call must fail, and Claude must ask you to connect again. When you connect again, the sign-in page shows a command to run.
