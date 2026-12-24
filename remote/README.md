<h1 align="center">
  <img src="../assets/logo.svg" alt="" width="48" align="absmiddle" />
  garmin-personal-mcp-remote
</h1>

<p align="center"><b>Ask Claude or ChatGPT about your Garmin training, on the web or on your phone, with a server that you run yourself.</b></p>

<p align="center">
  <b><a href="#quick-start">Quick start</a></b> &middot;
  <b><a href="guide/how-it-works.md">How it works</a></b> &middot;
  <b><a href="guide/README.md">Guide</a></b> &middot;
  <b><a href="guide/problems.md">Problems and solutions</a></b>
</p>

<p align="center">
  <a href="#status"><img src="https://img.shields.io/badge/status-preview-orange.svg" alt="Status: preview" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D24-brightgreen.svg" alt="Node.js 24 or later" /></a>
  <a href="https://codecov.io/gh/indaco/garmin-personal-mcp?flags%5B0%5D=remote"><img src="https://codecov.io/gh/indaco/garmin-personal-mcp/branch/main/graph/badge.svg?flag=remote" alt="Code coverage" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://www.jetify.com/devbox/docs/contributor-quickstart/"><img src="https://www.jetify.com/img/devbox/shield_galaxy.svg" alt="Built with Devbox" /></a>
</p>

[garmin-personal-mcp](../README.md) runs on your computer, and only the apps on that computer can use it.
This server makes the same Garmin data available to assistants on the internet, such as Claude and
ChatGPT, on the web and in the mobile app. You run it on your own computer, a home server or a VPS.

The project started on your computer, to keep your data private. This server follows the same idea. A
shared server would ask you to trust its owner with your Garmin API key. So you run your own, and the
key is yours only. This needs some technical skill, and the guide shows each step.

- **Yours**: one server for one person. There is no shared server, and the project does not get your
  data.
- **Your dashboard in the chat**: ask for a training dashboard, choose its sports, theme, layout and
  languages, and open it in the chat with new data each time.
- **Your year in review**: ask for the card of a year, and see it in the chat.
- **Read-only**: it changes nothing in Garmin.
- **A login**: an app gets access only after you type your password, and you can end its access at any
  time.
- **Your key stays on your server**: the assistant never gets your Garmin API key.

> [!WARNING]
> This is a preview. Its security was reviewed, but it has had no independent audit. Keep the public address open only while you test.

## What you can ask

- "How did I sleep this week, and how was my HRV?"
- "Compare my last long run with the one before."
- "Make a training dashboard with only my runs, in the paper theme."
- "Show my training dashboard in the chat."
- "Show my year card."

There are also prompts for a check of today (`train-today`), a review of the week (`week-review`), one
activity or a training block, and a readiness check before a race. The server also gives
`train-today`, `week-review` and `run-review` as MCP skills, which a client that loads MCP skills can
use when you ask in your own words.

The server keeps one dashboard. Custom widgets, a page that the assistant designs, a page for another
person and the automatic update are only in the [local server](../README.md): they need code or files on
your computer.

## Quick start

You need Docker, Git, and a [Garmin API key](../README.md#1-create-a-personal-api-key). Without Docker, you
need Node.js 24 or later and pnpm in its place. The full test takes these steps:

1. [Open a public address](guide/tailscale-funnel.md) with Tailscale Funnel. You do not need a domain.
2. [Start the server](guide/docker.md) with Docker, or [without Docker](guide/native.md) on Linux or macOS.
3. Connect [Claude](guide/connect-claude.md) or [ChatGPT](guide/connect-chatgpt.md) in the next hour, and type the password that the server gave you.

You can connect more than one app to the same server, for example Claude and ChatGPT. Use the same password for each app, and follow [Connect a second assistant](guide/second-assistant.md). Each app gets its own access, and you can end it without the others.

To run the server all the time, first read [where to run it](guide/hosting.md).

## Status

| Assistant                     | Status                                                                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Claude, web and mobile app    | Tested                                                                                                                        |
| ChatGPT, web and mobile app   | Tested on a Free plan. OpenAI lists custom MCP servers only for other plans: see the [guide](guide/connect-chatgpt.md#limits) |
| Claude Code and other clients | Refused by default, not tested                                                                                                |

## Good to know

- **Layout**: to change the boards, ask your assistant. A change that you make in the chat is not saved.
- **New sign-ins are closed by default**: only the first app can connect in the hour after `setup`. For each app after that, the sign-in page shows a command to run on your server. You cannot do this from the app on your phone.
- **Sign-in links**: type your password only if you started the connection yourself. With a link from
  another person, you can give that person your data.
- **Your disk**: the server does not encrypt your health data or your Garmin key.
  [Encrypt the disk](guide/hosting.md#rules-for-each-location) of the machine.
- **Garmin limit**: the server makes at most 100 calls to Garmin in a minute. If a first download stops
  there, ask again after a minute.
- **Sign in again**: access ends after 180 days, or after 30 days without use. Then connect again, and run the command that the sign-in page shows. `clients` shows when each access ends, and `doctor` names an app in its last 14 days.
- **Many requests from strangers** can stop new sign-ins while they last. An app that has access
  continues.

## Security

[SECURITY.md](../SECURITY.md#the-remote-server-preview) tells how the server protects your data, what it
does not protect, and how to report a vulnerability in private.

## Contributing

[CONTRIBUTING.md](../CONTRIBUTING.md#the-remote-server) has the code map and the tests of this package.

## License

[MIT](../LICENSE). [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) has the licenses of the bundled
packages. Garmin does not endorse this project.
