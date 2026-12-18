# Connect a second assistant

One server can give access to more than one app. In this example, Claude is connected, and you want to add ChatGPT. The other order works in the same way.

1. Keep the server running. Do not run `setup` again: the password stays the same.
2. Open a terminal on the machine of the server. With Docker, go to the folder of `compose.yaml`. Without Docker, go to the `remote` folder.
3. Add the server [in ChatGPT](connect-chatgpt.md#1-add-the-server) or [in Claude](connect-claude.md#1-add-the-connector).
4. The sign-in page shows **Allow this sign-in**. This is normal: only the first app, in the hour after `setup`, connects without a command.
5. Make sure that the page names the app that you connect. If it shows a different name, close the page.
6. Copy the command from the page, and run it in the terminal.
7. Click **I ran the command**. Then enter the same password, and click **Give access**.
8. Run the `clients` command. It must show the two apps.

   - With Docker: `docker compose exec garmin remote clients`
   - Without Docker: `node dist/main.js clients`

A sign-in ends 10 minutes after it starts. If it ended, start the connection again from the assistant, and use the command of the new page.

The first app stays connected. Each app gets its own access. To end the access of one app, run `revoke <id>` with its id from `clients`. The other app continues.

Do not run `setup --force` to add an app: it makes a new password, and ends the access of all apps.
