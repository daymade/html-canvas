# HTML Canvas

把一组可以交互的 HTML 原型放在同一张画布上。AI 写文件，你在画布上选方案、贴批注。下一轮，AI 能读到你选了哪个版本、具体指的是哪一处。

[English](README.md) · [Agent Skill](skills/html-canvas/SKILL.md) · [文件格式与 API](docs/format.md) · [MIT](LICENSE)

![侧边栏设计评审，其中三组方案从同一份原稿分支](docs/sidebar.png)

## 先试一遍

需要 Node.js 22 或更高版本。可以直接从 GitHub 运行。

```sh
npx --yes github:tt-a1i/html-canvas --demo
```

也可以下载源码运行。

```sh
git clone https://github.com/tt-a1i/html-canvas.git
cd html-canvas
npm run demo
```

示例在临时目录里生成一份原稿和十二个变体。试着双击搜索方案，在输入框里输入「团队」，再回到画布，选出一种搜索框和一种列表样式。示例可随意改动，下次启动会得到一份新的副本。

滚轮缩放，拖动空白处平移，点分组标题聚焦这一组。双击原型或点「逐张看」可以操作真实页面、切换方案和标记决定。选择「批注」后点页面上的具体位置，写完保存。按 Esc 或点「返回画布」回到全览。

### 做一张离线画布

在仓库目录运行一次下面的命令，就能得到一个可以独立使用的文件。

```sh
node bin/html-canvas.mjs export --blank --out canvas.html
```

用浏览器打开 `canvas.html`，拖进去几个 HTML 原型就能开始评审。打开画布的电脑不需要安装 Node。

- **复制反馈** 会复制画布名、文件名、取舍、批注和位置，可以直接粘贴给 AI。原型源码不会被复制。
- **保存副本** 会把原型和评审结果一起下载成新的 HTML 文件。离线编辑时，记得在关闭前保存。

## 用在自己的项目里

在仓库目录执行一次 `npm link`，即可在其他项目里用 `html-canvas`。也可以把下文的 `html-canvas` 换成 `node /仓库路径/bin/html-canvas.mjs`。

```sh
html-canvas ./prototypes
```

浏览器会打开本机的画布。把 HTML 拖进去，或者让 AI 直接往这个目录写文件。文件名就是版本的身份，目录就是分组。修改文件后画布会刷新。

```text
prototypes/
├── base.html
├── 01-查找页面/
│   ├── A.html
│   └── B.html
└── 02-列表与图标/
    ├── A.html
    └── B.html
```

普通 HTML 就能显示。想指定尺寸、连线和设计说明时，在变体的 `<head>` 里加上需要的项。

```html
<title>B · 常驻快捷键</title>
<meta name="canvas-width" content="390">
<meta name="canvas-height" content="844">
<meta name="canvas-parent" content="base.html">
<meta name="canvas-description" content="输入前就能看到快捷键，方便高频操作。">
```

`canvas-parent` 填相对于画布根目录的完整文件路径，包括扩展名。默认视口为 1280 × 800，宽高可分别设为 100 到 4096 的整数。下一轮另存为新文件，把上一轮选中的版本设为父级，就能保留过去的方案和意见。

## 交给 AI 继续做

把仓库里的 [SKILL.md](skills/html-canvas/SKILL.md) 交给支持 Agent Skills 的编程助手。也可以直接这样说。

> 给这个侧边栏做三版搜索框，放进 prototypes 目录，用 HTML Canvas 打开。保留原稿，说明每版的取舍，等我选。

评审完再说。

> 读一下画布反馈。用我选中的搜索框和列表样式做下一版，保留原来的文件。

AI 可以直接运行这些命令。

```sh
html-canvas ./prototypes --no-open
html-canvas feedback ./prototypes
html-canvas export ./prototypes --out review.html
html-canvas feedback review.html
```

本地评审数据保存在原型目录下的 `.html-canvas/state.json`。生成的 `.html-canvas/feedback.md` 包含文件路径、决策、批注和相对坐标，可以直接给 AI 读。原型本身保持原样。移动或重命名文件会改变它的身份。

## 分享与边界

- 导出的单个 HTML 包含所有原型源码和批注。发送前请先检查内容。收件人可以直接打开、评审、重新导出，把新文件发回来。离线编辑与原目录独立。
- 使用自包含的 UTF-8 `.html` 或 `.htm`。请内联脚本、样式和图片。相对资源路径、需要登录或依赖同源存储的应用可能无法工作。
- 服务只监听 `127.0.0.1`。原型在启用脚本的隔离 iframe 里运行。只打开信任的文件，脚本仍可能尝试联网。画布目录请只放希望参与评审的内容。
- 在终端按 Ctrl+C 停止服务。若要在指定端口运行，可以加上 `--port 4312`。

## 开发

```sh
npm test
npm ci
npm run test:browser
```

运行画布和 Node 测试不需要安装依赖。浏览器测试使用 Playwright Core 和本机 Chrome。
