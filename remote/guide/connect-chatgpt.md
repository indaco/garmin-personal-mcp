# Connect ChatGPT

Status: tested with Docker and Tailscale Funnel. We connected ChatGPT on the web, on a Free plan, on
18 December 2026. The server then also worked in the mobile app. Read the [limits](#limits) first.

The steps come from the
[OpenAI help center](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt)
on 16 December 2026.

## Limits

- OpenAI lists custom MCP servers only for the Business, Enterprise and Edu plans. Our test was on a Free plan, and the connection worked. We did not test the other plans, and OpenAI can change this.
- Add the server on the web. The OpenAI help center names only ChatGPT on the web, but in our test the mobile app could use the server too.
- In a Business workspace, only an administrator or an owner can add a server.

## Before you start

- Start the server [with Docker](docker.md) or [without Docker](native.md).
- Get the password that `setup` showed.
- Open a terminal on the machine of the server. You can need it for the sign-in.

## 1. Add the server

1. Open [chatgpt.com/plugins](https://chatgpt.com/plugins).
2. Click the plus button. Then click **Add custom MCP server**.
3. Enter the name `Garmin Personal (remote)`.
4. Enter the public address of your server with `/mcp` at the end, for example
   `https://<machine>.<tailnet>.ts.net/mcp`.
5. Select **OAuth** for the authentication.
6. Read the warning. If you agree, select **I understand and want to continue**.
7. Click **Create as a plugin**.

## 2. Sign in

1. The sign-in page of your server opens. If it shows **Allow this sign-in**, make sure that it names `chatgpt.com`. Run the command of the page on your server. Then click **I ran the command**.
2. The page now asks for the password. Make sure that it shows `chatgpt.com` two times: as the app, and as the address you go back to. If a page shows a different name, close it.
3. Enter the password. Click **Give access**.

Is a different app connected already? Use the same password, and follow [Connect a second assistant](second-assistant.md).

The page **Allow this sign-in** comes when `setup` ran more than one hour ago, or when a different app signed in after it. A sign-in ends 10 minutes after it starts: if it ended, start again.

## 3. Do a test

1. Start a new chat.
2. Type `@`, and select `Garmin Personal (remote)`.
3. Send the messages of the table in [Connect Claude](connect-claude.md#3-do-a-test-on-the-web).

## 4. Do a test on your phone

1. Open the ChatGPT app. Use the same account.
2. Start a new chat.
3. Ask ChatGPT to use `Garmin Personal (remote)`, with the same messages.
