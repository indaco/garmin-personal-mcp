# Year card

The year card is your training year as a short story to share: animated slides, and buttons that
save the card as a video or an image. The server makes it on your computer from its local cache. It
makes no Garmin request, and no other service gets your data.

- [Make the card](#make-the-card)
- [The slides](#the-slides)
- [Save and share](#save-and-share)
- [What the card leaves out](#what-the-card-leaves-out)
- [Days that the cache does not have](#days-that-the-cache-does-not-have)
- [Clients](#clients)

## Make the card

Ask your assistant, for example "make my year card" or "make my year card of 2025". The assistant
calls the `showYearCard` tool:

| Argument | Values                                                                 | Default                                      |
| -------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| `year`   | a year from 2000 to this year                                          | this year; until 14 January, the year before |
| `path`   | a dashboard page: its theme, languages, sports and excluded data apply | `garmin-dashboard.html` in the data folder   |

A `path` to a page that does not exist is an error. The tool writes the card as
`garmin-year-<year>.html` in the data folder and replaces an older card of the same year. Open the
file in a browser: it works offline.

From a terminal, the [`year-card` command](cli.md#year-card) writes the same file:

```bash
npx -y @indaco/garmin-personal-mcp@latest year-card 2026
```

## The slides

The card plays its slides one after the other, about 5 seconds each, and stops on the last one.

| Slide                | What it shows                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| Your training year   | the hours, the sessions, the kilometres and the active days of the year                                        |
| Where the hours went | the hours of each sport, most hours first                                                                      |
| Your biggest month   | the hours of each month, and the month with the most hours                                                     |
| Streak               | the longest run of weeks with training (else of days), the longest daily streak, and the most consistent month |
| Your longest session | its date, sport, time and distance                                                                             |
| Running bests        | the best time of the year for 1 km, 1 mile, 5 km, 10 km, half and marathon, and the time it beat               |
| Your favourite day   | the sessions of each weekday, and the time of day you train most                                               |
| The summary          | the year in one card, with the sports as a coloured stripe                                                     |

A slide without data is left out: a year without runs has no running bests. A year without sessions
has one slide that says so.

To move between the slides, tap the right or the left part of the card, or use the arrow keys. Press
and hold the card, or use the **Pause** button or the space bar, to stop it. The card follows your
system setting for reduced motion.

The buttons under the card are icons: **Pause**, **Save image**, **Video**, **Share**, **Theme**
and **Language**. Each icon names itself on hover and to a screen reader. **Save image**, **Share**,
**Theme** and **Language** open a small menu: move in it with the arrow keys, Home and End, and
close it with Escape. The theme and language menus show only when the dashboard page has more than
one theme or language.

## Save and share

### The video

**Video** makes a video of every slide, with its animation, and shows it in a window with a **Save**
button. The video is an MP4 (H.264) of 1080 × 1920 pixels at 30 frames a second, 3 seconds a
slide, with no sound: about 24 seconds and a few MB for a full year. It has the size of a phone
story. A site can limit the size or the length of a video: read its rules when it refuses the file.
The file is `garmin-year-<year>.mp4`.

The browser makes the video on your computer, faster than it plays: a few seconds in a recent
browser. A status line under the buttons shows the progress, with a **Cancel** button. A browser
that cannot encode H.264 makes a WebM (VP9) file in its place, `garmin-year-<year>.webm`, which
some sites do not take. A browser that can make neither says so: save an image in its place. The
card keeps the video until you change the theme or the language.

### Share

**Share** makes the video (when it is not made yet) and opens a menu:

- **Share video…** opens the share sheet of your system with the video file, where you pick the
  app: Instagram, TikTok and Facebook are there. It shows only in a browser that has a share
  sheet.
- **WhatsApp**, **X**, **Threads** and **Bluesky** save the video, then open the post page of that
  site with the text "My <year> training year". Add the saved file to the post there: a web link
  cannot attach a file.

The entries wait for the video. The card sends no file and no figure to any site: a post link
carries only the text "My <year> training year", and only you add the file.

### The images

**Save image** opens a menu. **Save story image** saves a PNG of 1080 × 1920 pixels, for a story or
a status. **Save square image** saves a PNG of 1080 × 1080, for a post. The image has the theme of
the card, the year, the four main figures and, on the story size, the top four sports with their
icons.

The card also shows the image in a window. When no file was saved (some chat windows block a
download), right-click or long-press the image to save it.

## What the card leaves out

The card is made to be shared, so it keeps only what its slides show:

- no activity names, places or routes;
- no HRV, resting heart rate, sleep, training load or the load estimates;
- no title, headline or coach notes of the dashboard page: only its theme and languages.

The units of your Garmin profile apply. A dashboard page that leaves out a sport or data (its
`sports` and `exclude` [settings](dashboard.md#page-settings)) leaves it out of the card too.

## Days that the cache does not have

The card reads only the local cache, the same data as the dashboard and the
[year review](year-review.md). A day that the cache does not have is not a rest day: a value the
cache does not have shows as missing, never as 0. When the cache does not have every day of the
year, the card shows the days it covers (for example "Mar 1 to Nov 30 only"), and the months without
data are hatched. Today alone does not count as missing: the next dashboard update adds it.

To add the missing days, ask your assistant for the year review (`getYearReview`): it asks you
before it fetches them. Then make the card again.

## Clients

| Client                                                | What you get                                                |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| Every client                                          | the card file in the data folder, and its path in the reply |
| Claude Desktop and other clients that show MCP Apps   | also the card in the chat (not tested yet)                  |
| Claude Code, the Codex CLI and other terminal clients | the path of the file: open it in a browser                  |

In the chat, the save buttons ask the client to download the image or the video when the client
offers it. Otherwise the card saves it as a link download, and a post link opens through the
client. The share sheet in the chat is not tested.
