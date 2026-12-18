# How it works

Each call from an assistant stops first at a gate on your machine. The gate examines the token of the call. Only a call with a valid token gets to the Garmin server.

![You ask Claude or ChatGPT a question. It calls the public HTTPS address with a token. The gate on your machine examines the token. Then garmin-personal-mcp gets the data from Garmin with your key.](assets/architecture.svg)

<!-- Made with archify (https://github.com/tt-a1i/archify). Edit assets/architecture.json, not the SVG. In this folder:
  node ~/.claude/skills/archify/bin/archify.mjs finalize architecture assets/architecture.json architecture.html --quality showcase
  rm -f assets/architecture.svg
  node ~/.claude/skills/archify/bin/export-svg.mjs architecture.html assets/architecture.svg auto
Then delete the architecture.* files in this folder. -->

- The green arrows show the path of a question.
- The dashed red arrows show the sign-in and the token check. After the first app, each sign-in also needs a command that you run on the server.
- The purple boxes are files on your disk.

## You sign in one time for each app

1. The assistant calls the server without a token. The gate answers 401, and tells where the login is.
2. The assistant opens the login in your browser. The login accepts only the apps on its list.
3. The login makes sure that you allowed this sign-in. The first one in the hour after `setup` is allowed. For each other one, the page shows a command with a code. You run it on the server.
4. You enter the password. The page shows which app asks for access.
5. Your browser takes a code back to the assistant. The code works one time, for 60 seconds.
6. The assistant exchanges the code for an access token and a refresh token.

Thus, after the first app signed in, a stolen password is not sufficient: its thief cannot run the command on your server.

## Each question

1. The assistant calls a tool with its access token.
2. The gate makes sure that the token is valid, and that it is for this server.
3. `garmin-personal-mcp` gets the data from Garmin with your key.
4. The assistant receives the result. It does not receive your Garmin key.

An access token is valid for one hour. The assistant then uses its refresh token to get a new one. Each refresh token works one time. If it is used two times, the access ends.

## What the design does not protect

- A person who can read the disk can read your Garmin key and your health data.
- The company of the assistant receives each answer.
