# HTML Canvas

Review working HTML prototypes side by side. Your coding agent writes files, you choose variants and pin feedback, and the agent reads those decisions back before the next iteration.

[简体中文](README.zh-CN.md) · [Agent Skill](skills/html-canvas/SKILL.md) · [File format and API](docs/format.md) · [MIT](LICENSE)

![A sidebar review with an original design, three groups of variants, and pinned notes](docs/sidebar.png)

## Try the sample board

Use Node.js 22 or newer. The viewer needs no build and has no runtime dependencies.

```sh
npx --yes github:tt-a1i/html-canvas --demo
```

Or run it from source.

```sh
git clone https://github.com/tt-a1i/html-canvas.git
cd html-canvas
npm run demo
```

The demo opens a temporary copy of an original sidebar and twelve variations. Double-click a search variant, type `团队` to try the filter, then return to the canvas. Pick your favorite search field and selection style separately. Restarting the demo gives you a fresh copy.

Scroll to zoom, drag the background to pan, or click a group heading to focus it. Double-click a prototype or use **逐张看** to interact, move between versions and record a decision. Choose **批注**, click a point and save a comment. Press Esc or use **返回画布** to return. The viewer currently uses Simplified Chinese.

### Take a canvas offline

```sh
node bin/html-canvas.mjs export --blank --out canvas.html
```

Open `canvas.html` in a browser and drop in one or more HTML files. The exported canvas runs without Node. **复制反馈** copies the board name, file names, decisions and pinned comments for a chat, leaving out the prototype source. **保存副本** downloads a complete, editable HTML file with your changes. The original file stays unchanged.

## Review your own prototypes

Run `npm link` once inside the checkout to use `html-canvas` in other projects. Alternatively, replace `html-canvas` below with `node /path/to/html-canvas/bin/html-canvas.mjs`.

```sh
html-canvas ./prototypes
```

A local board opens in your browser. Drop HTML files onto the board, or let an agent write directly to that directory. Each path identifies a version. Folders group alternatives. Saving changes refreshes the board.

```text
prototypes/
├── base.html
├── 01-Search/
│   ├── A.html
│   └── B.html
└── 02-Selection/
    ├── A.html
    └── B.html
```

Plain HTML works. Add any of these optional tags to a variant’s `<head>` to control its viewport, draw a connection to its parent, or explain a design decision.

```html
<title>B · Persistent shortcut</title>
<meta name="canvas-width" content="390">
<meta name="canvas-height" content="844">
<meta name="canvas-parent" content="base.html">
<meta name="canvas-description" content="Show the shortcut before typing for frequent visitors.">
```

Use the parent’s path relative to the **board root**, including its extension. The default viewport is 1280 × 800. Each dimension accepts integers from 100 to 4096. To preserve history, save the next iteration as a new file and point it at the chosen variant.

## Work with a coding agent

Give your agent the [HTML Canvas skill](skills/html-canvas/SKILL.md) or try these prompts. A chat without access to your files can use the review text from **复制反馈**.

> Make three search fields for this sidebar. Save them under prototypes, keep the original, explain each trade-off, then open HTML Canvas for review.

After reviewing the board, ask for a new version.

> Read the canvas feedback. Combine the search field and row style I picked into a new version. Keep the earlier files.

The agent can use these commands directly.

```sh
html-canvas ./prototypes --no-open
html-canvas feedback ./prototypes
html-canvas export ./prototypes --out review.html
html-canvas feedback review.html
```

Decisions and positions live in `.html-canvas/state.json` inside the prototype folder. Generated `.html-canvas/feedback.md` includes paths, choices, comments and relative coordinates. The source HTML stays untouched. Moving or renaming a file changes its identity.

## Sharing and boundaries

- A single HTML export includes **all prototype source and comments**. Check these before sharing. Reviewers can open the file, edit it offline and return a new export. Offline edits stay separate from the original directory.
- Use self-contained UTF-8 `.html` or `.htm` files. Inline CSS, scripts and images. Relative assets, sign-in flows and apps relying on same-origin storage may not work.
- The server listens on `127.0.0.1`. Previews run in sandboxed iframes with scripting enabled. Only open trusted files. Scripts may still try to access the network. Keep the watched folder limited to material intended for review.
- Stop the server with Ctrl+C. Add `--port 4312` if you need a fixed port.

## Development

```sh
npm test
npm ci
npm run test:browser
```

The Node tests run without an install. The browser suite uses Playwright Core and a local Chrome installation.
