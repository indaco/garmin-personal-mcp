import { html } from "hono/html";

const REPOSITORY = "https://github.com/indaco/garmin-personal-mcp";

// assets/logo.svg. In the page itself: its policy lets it load no image
const mark = html`<div class="mark">
  <svg viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="8.7" fill="#0e1217" />
    <circle cx="16" cy="16" r="10" fill="none" stroke="#7cc4ff" stroke-width="4.5" opacity=".3" />
    <path
      d="M16 6a10 10 0 1 1-10 10"
      fill="none"
      stroke="#3ecf8e"
      stroke-width="4.5"
      stroke-linecap="round"
    />
    <circle cx="16" cy="16" r="3.4" fill="#7cc4ff" />
  </svg>
  garmin-personal-mcp
</div>`;

/** The triangle before an error. */
export const warning = html`<svg viewBox="0 0 20 20" aria-hidden="true">
  <path d="M10 1 19.5 18H.5Z" fill="#0e1217" />
  <path d="M10 7v5M10 14v2" stroke="#ffffff" stroke-width="2" />
</svg>`;

/**
 * A page of the sign-in, in the look of the website (site/styles/base.css has the same colours). It
 * loads nothing and has no script, because a password is typed here: the fonts are those of the device.
 * `html` escapes each value of the body.
 */
export const signInPage = (body: unknown, nonce: string | undefined) =>
  html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Garmin sign-in</title>
        <style nonce="${nonce}">
          :root {
            color-scheme: light dark;
            --sky: #7cc4ff;
            --mint: #3ecf8e;
            --teal: #0b6e6e;
            --amber: #f2c94c;
            --slate: #c9d3dc;
            --field-ink: #0e1217;
            --every-deep: #26303d;
            --code-fg: #e6ebf2;
            --bg: #ffffff;
            --ink: #0e1217;
            --text: #1a2230;
            --muted: #55626e;
            --link: #1b6ab0;
            --rule: #d5dbe1;
            --focus: #1b6ab0;
          }
          @media (prefers-color-scheme: dark) {
            :root {
              --bg: #0e1217;
              --ink: #f2f5f8;
              --text: #e6ebf2;
              --muted: #8d99aa;
              --link: #7cc4ff;
              --rule: #26303d;
              --focus: #f2c94c;
            }
          }
          * {
            box-sizing: border-box;
          }
          body {
            display: flex;
            flex-direction: column;
            min-height: 100vh;
            margin: 0;
            background: var(--bg);
            color: var(--text);
            font:
              400 17px/1.5 "Hanken Grotesk",
              "Helvetica Neue",
              Arial,
              sans-serif;
            -webkit-font-smoothing: antialiased;
          }
          body > * {
            width: 100%;
            max-width: 1120px;
            margin: 0 auto;
            padding: 0 max(24px, env(safe-area-inset-right, 0px)) 0
              max(24px, env(safe-area-inset-left, 0px));
          }
          h1,
          h2,
          p,
          dl,
          dd {
            margin: 0;
          }
          a {
            color: var(--link);
            text-underline-offset: 3px;
          }
          :focus-visible {
            outline: 3px solid var(--focus);
            outline-offset: 3px;
          }
          code {
            font:
              500 0.86em/1.5 "JetBrains Mono",
              ui-monospace,
              "SF Mono",
              Menlo,
              monospace;
          }
          .mark {
            display: flex;
            align-items: center;
            gap: 10px;
            color: var(--ink);
            font-weight: 600;
          }
          .mark svg {
            width: 26px;
            height: 26px;
          }
          header .mark {
            height: 64px;
            border-bottom: 2px solid var(--ink);
            font-size: 15px;
          }
          main {
            flex: 1;
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 40px 48px;
            align-content: start;
            align-items: start;
            padding-block: 56px;
          }
          .lead {
            display: grid;
            gap: 32px;
          }
          .side {
            display: grid;
            gap: 16px;
          }
          h1 {
            color: var(--ink);
            font-size: clamp(38px, 5.2vw, 60px);
            font-weight: 300;
            line-height: 0.98;
            letter-spacing: -0.03em;
            text-wrap: balance;
          }
          .who {
            color: var(--ink);
            font-size: 20px;
            overflow-wrap: anywhere;
          }
          dl {
            border-top: 2px solid var(--ink);
          }
          dt {
            margin-top: 14px;
            color: var(--link);
            font-size: 15px;
            font-weight: 600;
          }
          dd {
            overflow-wrap: anywhere;
          }
          dd:not(:last-child) {
            padding-bottom: 14px;
            border-bottom: 1px solid var(--rule);
            color: var(--ink);
            font-size: 20px;
          }
          /* a field keeps its colour and its dark ink in both themes */
          .field {
            --focus: var(--field-ink);
            padding: 24px;
            color: var(--field-ink);
          }
          .sky {
            background: var(--sky);
          }
          .mint {
            background: var(--mint);
          }
          .teal {
            background: var(--teal);
          }
          .amber {
            background: var(--amber);
          }
          .slate {
            background: var(--slate);
          }
          [role="alert"] {
            display: flex;
            gap: 10px;
            margin-bottom: 18px;
            padding: 12px 14px;
            background: #ffffff;
            border: 2px solid var(--field-ink);
            font-weight: 600;
          }
          [role="alert"] svg {
            flex: none;
            width: 20px;
            height: 20px;
            margin-top: 3px;
          }
          label {
            display: block;
            margin-bottom: 8px;
            font-size: 15px;
            font-weight: 600;
          }
          input,
          button {
            display: block;
            width: 100%;
            min-height: 56px;
            padding: 0 18px;
            border: 2px solid var(--field-ink);
            border-radius: 0;
            font: inherit;
          }
          input {
            background: #ffffff;
            color: var(--field-ink);
          }
          input[aria-invalid] {
            border-width: 4px;
          }
          button,
          .next {
            margin-top: 16px;
            background: var(--field-ink);
            color: #ffffff;
            font-weight: 600;
            cursor: pointer;
          }
          button:hover,
          .next:hover {
            background: var(--every-deep);
          }
          .next {
            display: inline-block;
            padding: 14px 22px;
            text-decoration: none;
          }
          h2 {
            margin: 32px 0 8px;
            font-size: 20px;
            line-height: 1.3;
          }
          h2:first-child {
            margin-top: 0;
          }
          h2 ~ p {
            margin-top: 12px;
          }
          .command {
            display: block;
            margin-top: 8px;
            padding: 14px 18px;
            background: var(--field-ink);
            color: var(--code-fg);
            font-size: 14px;
            overflow-wrap: anywhere;
            user-select: all;
          }
          .stripes {
            display: grid;
            gap: 8px;
          }
          .stripes i {
            height: 8px;
          }
          footer {
            display: flex;
            flex-wrap: wrap;
            gap: 12px 28px;
            align-items: center;
            padding-block: 32px 40px;
            color: var(--muted);
            font-size: 14px;
          }
          footer p {
            flex-basis: 100%;
            padding-right: max(0px, calc(100% - 75ch));
          }
          @media (max-width: 760px) {
            main {
              grid-template-columns: minmax(0, 1fr);
              gap: 28px;
              padding-block: 32px;
            }
            .field {
              padding: 20px;
            }
          }
        </style>
      </head>
      <body>
        <header>${mark}</header>
        <main>${body}</main>
        <div aria-hidden="true">
          <div class="stripes">
            <i class="sky"></i><i class="mint"></i><i class="teal"></i><i class="amber"></i
            ><i class="slate"></i>
          </div>
        </div>
        <footer>
          ${mark}
          <a href="${REPOSITORY}/blob/main/remote/guide/README.md" target="_blank" rel="noreferrer"
            >Guide</a
          >
          <a href="${REPOSITORY}" target="_blank" rel="noreferrer">GitHub</a>
          <a href="${REPOSITORY}/blob/main/LICENSE" target="_blank" rel="noreferrer">MIT license</a>
          <p>
            This server belongs to the person who installed it. Garmin does not endorse this
            project, and the project has no affiliation with Garmin.
          </p>
        </footer>
      </body>
    </html>`;
