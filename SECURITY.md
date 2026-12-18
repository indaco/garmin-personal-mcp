# Security Policy

## How the server protects your data

- **API key**: the server reads the key from an environment variable or from a file. Give the
  file the permission `600`, so that only you can read it. The server sends the key only to the
  Garmin token endpoint.
- **Access token**: the server keeps the token in memory only. It never writes the key or the
  token to the log, and no tool returns them.
- **Ids and personal details**: tool results leave out your Garmin user id, name, user name, email
  address, phone number, birth date and profile image, and the ids of your devices and daily records. They leave
  out the location of a profile too, but not the place of an activity. This applies also to `raw`
  answers and to `garminGet`.
- **Read-only**: the server sends only GET requests to the Personal API. It sends one POST request to get the token.
- **Exercise catalogue**: the server gets the catalogue from `connect.garmin.com` without your
  token.
- **Dashboard page**: a page from the template has a Content-Security-Policy. It blocks the
  requests that the page and its custom widgets send in the background with fetch or
  XMLHttpRequest, and images, scripts and styles from the web. It does not cover WebRTC
  connections, and it cannot stop code that opens another web address. Add only custom widgets
  that you asked for. The server asks you before it saves new widget code in the widget library,
  which goes into every page. It never takes the widgets of a page into the library by itself,
  because the page can come from another person.
- **Freeform page**: a freeform page is code that the assistant writes. The prompt asks for a
  policy and for a Chart.js tag with a hash. The server does not check this code, so a freeform
  page can have no policy and can load any script from the web. The server asks you before it saves
  such a page, also in place of a page that exists. A yes is for that exact code only. A freeform
  page from an older version has no policy until you build it again.
- **Questions**: the server asks in a form of your client. A client that cannot show a form gets no
  question, and the server then saves the widget or the page at once.
- **Dashboard in the chat**: each tool tells the client that only the assistant can call it (MCP
  Apps visibility `model`). A client that obeys this rule does not let the page in the chat, or a custom widget in it, call a tool.
- **Key file**: `setup` reads the key from a hidden prompt or from stdin, never from an argument, because a shell keeps its arguments in the history. It saves the file so that only you can read it: mode 600 on macOS and Linux, an ACL with `icacls` on Windows. An administrator of the computer can still read it. When `icacls` fails, the key is saved and the output gives the command to run.
- **Local data**: the data folder has your .FIT files, the dashboard cache and the page, with your health data. A .FIT file can have your GPS track. The server creates these files so that only you can read them: mode 600 in folders of mode 700 on macOS and Linux. A file that exists keeps its mode, except a page whose `shared` setting changes. On Windows, the files get the access of their folder, but the script that Task Scheduler runs is in your profile folder, so a data folder that others can write does not let them change it. On macOS and Linux, a page with the `shared` setting (a page for your coach) gets mode 644 when it is made or when the setting is turned on, so that other users of the computer can read it, for example through a shared folder or a web server. Turning the setting off gives the page mode 600 again. A folder that the server makes stays 700, so put the page in a folder that others can already open. To share another page in this way, give it mode 644 yourself. The log folder of the server is private too: mode 700 on macOS and Linux, and the server makes it private when an older version left it readable by others. The log file of the server is mode 600. `.gitignore` excludes `api-key`, `*.fit` and `*.zip` files.
- **Your assistant**: your AI app reads the results of the tools. Your Garmin data, for example sleep, heart rate and weight, can then go to the provider of your assistant's model, under the terms of that provider. The server cannot control this.
- **Paths**: `garminGet` accepts only a relative API path. It refuses a full URL, `..` and the path of the token service, so the token goes only to the Personal API host and no tool returns it. It refuses an answer that comes from another host after a redirect, except for an activity file.
- **Windows**: a dashboard path on another computer (`\\server\share`) is refused before the server
  opens it, because Windows signs in to that computer when a file is opened. A data folder that you
  put on a share still works. The server starts `icacls` and `schtasks` from the `System32` folder.
- **Revoke the key**: you can revoke the key at any time on the Garmin Connect page where you
  created it.

## The remote server (preview)

`@indaco/garmin-personal-mcp-remote` makes the server available on the internet, for one owner. It is a preview: AI agents reviewed its security under the maintainer's direction, but it has had no independent audit. The points above apply to it too, with these differences:

- **You host it**: the project runs no shared server and does not get your data. The person who controls the machine can read your key and your health data. The server does not encrypt them on the disk.
- **Sign-in**: an app gets access only after you type the password on the sign-in page. `setup` makes a random password, shows it one time and keeps only its hash. `setup --force` makes a new password and ends the access of all apps.
- **New sign-ins are closed by default**: the server lets in the first sign-in in the hour after `setup`. For each other sign-in, the page shows a code, and you run `allow <code>` on the server. It lets in only that sign-in, for at most 10 minutes. The page refuses each other password, also the correct one. Thus, after the first app signed in or the hour ended, a person with a stolen password also needs your server. `revoke` and `setup --force` end a permission that was not used. An app that has access continues to operate. If the clock of the server goes back, a permission that was not used can become valid again.
- **Apps**: only the apps of claude.ai and ChatGPT can ask for access. You can add others with
  `GARMIN_REMOTE_CLIENTS`.
- **Access of an app**: an access token is for this server only and is valid for one hour. A refresh token works one time, and a second use ends the access. The access ends after 180 days, or after 30 days without use. `clients` lists the apps, and `revoke` ends their access at once: the server refuses the next request, and it keeps no stream open. The server keeps only hashes of the tokens. `activity` lists the last sign-ins, wrong passwords and ends of access: the time, the event and the app, without a password or a token.
- **What an app can do**: it can read your Garmin data and change the one dashboard that the server keeps. It can also write the year card of a year. This replaces the file `garmin-year-<year>.html` in the data folder, without a copy. The server refuses code for the dashboard, and does not ask a question about it. The app cannot set a schedule, or read a file outside the data folder. It does not get your Garmin key, your Garmin token or the password.
- **Copies of the dashboard**: before each change, the server copies the page to
  `garmin-dashboard.html.<time>.bak` in the data folder. The copies of the last 10 changes stay, and the first copy of each of the last 7 days with a change. An app that makes more than 10 changes on one day can thus remove the work of that day, but not the page from before it. Changes on 7 different days can remove all the copies from before them. An app cannot read, restore or delete the copies directly: to go back, [run `restore` on your server](remote/guide/problems.md#get-an-older-dashboard-back).
- **Limits**: the server limits the size of the dashboard, its languages and its widgets, and the size of an answer from Garmin. It also limits the calls to Garmin, the calls of the apps in a minute and at the same time, the open connections, the wrong passwords and the requests to the public pages. Many requests from strangers can stop new sign-ins while they last.
- **Network**: the server listens only on the same machine (`127.0.0.1`), or only to its proxy with `compose.caddy.yaml` or `compose.traefik.yaml`. It has no encryption of its own: use a tunnel or a proxy with HTTPS. Cloudflare Tunnel can read the traffic; Tailscale Funnel and your own proxy do not show it to another company.
- **Sign-in links**: type the password only if you started the connection yourself. With a link from another person, you can give that person access to your data. The server cannot see the difference. Run `allow` only for a connection that you started yourself, also when a page or a person asks you to.

## Reporting a Vulnerability

Report a vulnerability in private through GitHub:
[open a draft security advisory](https://github.com/indaco/garmin-personal-mcp/security/advisories/new).

Do not open a public issue, pull request or discussion for a possible vulnerability.

Give these details when you have them:

- the package (local or remote), its version or commit, and your MCP client
- the steps to reproduce the problem, or a proof of concept
- what an attacker can get, for example the API key, the access token or personal data

Do not send your own API key, access token, remote password, public address or health data in the report. Test only a server that is yours.

## What to Expect

- an acknowledgement in 7 days or less
- a fix, or a decision about the report, before the advisory is published
- credit in the advisory, if you want it

## Scope

The server handles a personal API key, an access token and personal health data. These are
examples of problems in scope:

- the key or the token goes to a log, to stdout, to a tool result or to a host other than Garmin
- a tool argument makes the server send the token to a different host
- the server reads or writes a file other than: the key file, the log, the files in the data
  folder, a dashboard page at the path that a tool or a command gets (an `.html` file, the file
  that it links to, and its `.bak` files), and the job of the automatic refresh (a launchd plist, a crontab line, or a Task Scheduler task and its script). A write also makes a temporary file next to the file that it writes, for a short time. `doctor` also makes and removes an empty test folder, in the data and log folders or in their nearest parent that exists
- the server sends a request that changes data in Garmin Connect

For the remote server, also:

- a person without the password gets access, or an app that is not on the list
- the sign-in page accepts a password for a sign-in that was not allowed
- an access continues after `revoke`, after `setup --force` or after its end date
- a stranger or an app with access can stop the server, or fill its memory or its disk
- an app with access gets the Garmin key, the Garmin token or the password, reads a file outside the data folder, or adds code to the dashboard page
