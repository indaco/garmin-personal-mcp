# Connect ChatGPT

The steps come from the
[OpenAI help center](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt)
on 16 December 2026.

## Limits

- OpenAI lists custom MCP servers only for the Business, Enterprise and Edu plans. We do not know if they operate on a Plus or Pro plan.
- Custom MCP servers operate only on the web, not in the mobile app.
- In a Business workspace, only an administrator or an owner can add a server.

## 1. Add the server

1. Start the server [with Docker](docker.md) or [without Docker](native.md).
2. Open [chatgpt.com/plugins](https://chatgpt.com/plugins).
3. Click the plus button. Then click **Add custom MCP server**.
4. Enter the name `Garmin Personal (remote)`.
5. Enter the public address of your server with `/mcp` at the end, for example
   `https://<machine>.<tailnet>.ts.net/mcp`.
6. Select **OAuth** for the authentication.
7. Read the warning. If you agree, select **I understand and want to continue**.
8. Click **Create as a plugin**.

## 2. Sign in

1. When the sign-in page of your server opens, make sure that it shows `chatgpt.com` two times. If it shows a different name, close the page.
2. Enter the password that `setup` showed. Click **Give access**.

If the page shows **New sign-ins are closed**, run the command of the page on your server. Then load the page again. A sign-in ends 10 minutes after it starts: if it ended, start again.

## 3. Do a test

1. Start a new chat.
2. Type `@`, and select `Garmin Personal (remote)`.
3. Send the messages of the table in [Connect Claude](connect-claude.md#3-do-a-test-on-the-web).
