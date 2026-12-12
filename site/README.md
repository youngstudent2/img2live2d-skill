# GitHub Pages

[介绍页](https://youngstudent2.github.io/img2live2d-skill/) 和 [互动演示](https://youngstudent2.github.io/img2live2d-skill/demo/) 共用示例的求解器、物理、网格和图集。浏览器直接渲染，页面不会上传立绘或调用摄像头。

在仓库根目录使用 Python 3.10+ 和 Node.js 22+ 构建。输出目录为 `_site/`。

```sh
python examples/little-devil-kouhai/scripts/verify_example.py
python site/build.py
python -m http.server 4277 --bind 127.0.0.1 --directory _site
```

访问 [本地介绍页](http://127.0.0.1:4277/) 和 [演示页](http://127.0.0.1:4277/demo/)。按钮下载的 Skill ZIP 只含安装目录和代码许可，角色文件随独立的 VTS 包分发。完整的 [Web Studio 与分层材料](../examples/little-devil-kouhai/) 在示例目录中。

## 模型更新

修改模型后，保持上述服务器运行，在另一个终端从仓库根目录执行以下命令。它们使用本机 Chromium 对实际模型截图，刷新加载时显示的静态帧和 16 个表情缩略图，再检查两页的交互。

```sh
npm ci --prefix examples/little-devil-kouhai --ignore-scripts --no-audit --no-fund
node site/render-art.mjs
python site/build.py
node site/test.mjs http://127.0.0.1:4277/
```

可用 `CHROMIUM_PATH` 指定浏览器，或在最后一个命令末尾追加本地截图目录。推送到 `main` 后，[发布工作流](../.github/workflows/pages.yml) 校验示例并部署静态文件。Pages 使用 GitHub Actions 作为发布源。
