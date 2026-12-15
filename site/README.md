# GitHub Pages

[介绍](https://youngstudent2.github.io/img2live2d-skill/) · [互动演示](https://youngstudent2.github.io/img2live2d-skill/demo/) · [表情画廊](https://youngstudent2.github.io/img2live2d-skill/expressions/) · [拆解实验室](https://youngstudent2.github.io/img2live2d-skill/explorer/) · [制作过程](https://youngstudent2.github.io/img2live2d-skill/making-of/) · [动态检查](https://youngstudent2.github.io/img2live2d-skill/quality/) · [下载](https://youngstudent2.github.io/img2live2d-skill/downloads/) · [使用手册](https://youngstudent2.github.io/img2live2d-skill/docs/)

八个页面都有中英文版。每个目录的 `index.html` 和 `index.en.html` 由 [pages.py](pages.py) 生成。[小恶魔学妹](../examples/little-devil-kouhai/)和 [Q版 Gemini娘](../examples/gemini-chibi/)在同一个演示页切换，沿用各自的模型和 WebGL 绑定。网页不会调用摄像头。

用 [Gemini 娘直达链接](https://youngstudent2.github.io/img2live2d-skill/demo/?model=gemini) 分享 T1 演示。旧 `/t1/` 书签会自动转到这里。更换 Gemini 模型后，运行 `node site/render-gemini-portraits.mjs` 更新六个表情头像，再构建网站。

## 本地预览

需要 Python 3.10+ 和 Node.js 22+。在仓库根目录运行以下命令，访问 [本地首页](http://127.0.0.1:4277/) 或 [英文版](http://127.0.0.1:4277/index.en.html)。

```sh
python examples/little-devil-kouhai/scripts/verify_example.py
python site/build.py
python -m http.server 4277 --bind 127.0.0.1 --directory _site
```

## 更新模型预览

模型改动后，先运行下方前两条命令，准备渲染输入。在另一个终端按上方命令启动本地服务，再继续刷新静态图、23 个表情循环和网页。需要 Chromium 和带 `libwebp_anim` 的 FFmpeg，可用 `CHROMIUM_PATH` 指定浏览器。

```sh
npm ci --prefix examples/little-devil-kouhai --ignore-scripts --no-audit --no-fund
python site/build.py --render-inputs
node site/render-art.mjs
node site/render-loops.mjs
python site/build.py
node site/test.mjs http://127.0.0.1:4277/
node site/test-t1.mjs http://127.0.0.1:4277/
node site/test-showcase.mjs http://127.0.0.1:4277/
```

检查 [art/](art/) 与 [loops/](loops/) 的结果，随模型一起提交。演示视频和截图在 [docs/media/](../docs/media/)，动态检查片段在 [qa/](../examples/little-devil-kouhai/qa/)，模型变化后需单独核对。

## 发布

- **网站。** 推送到 `main` 后，[Pages 工作流](../.github/workflows/pages.yml) 校验示例并构建、部署 `_site/`。仓库的 Pages 发布源应设为 GitHub Actions。
- **下载包。** 在准备发布的提交上创建并推送新的 `v主版本.次版本.修订号` 标签。[发布工作流](../.github/workflows/release.yml) 会在草稿中上传九个 ZIP 和 `SHA256SUMS.txt`，核对远端校验值后发布到 [GitHub Releases](https://github.com/youngstudent2/img2live2d-skill/releases)。

本地试打包前，按照[工具速查](../docs/tools.md)安装 Python 依赖。运行 `python scripts/package_release.py --tag v1.5.0 --output ../img2live2d-packages`。请按实际版本替换标签，输出目录需为空或尚未创建。脚本读取 Git 的 `HEAD`，在独立目录验证 Skill 的自检与回放，不会上传文件。
