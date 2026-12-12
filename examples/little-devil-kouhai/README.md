# 小恶魔学妹 · Little Devil Kouhai

[原始立绘](assets/master_4k.png) · [265 层 PSD](assets/kouhai_commercial_200layers_4k.psd) · [VTube Studio 模型](vts/kouhai_v3_VTS_share.zip) · [拆件](layers/) · [动态检查](qa/README.md) · [素材许可](LICENSE-ARTWORK.md)

这份示例从同一张 2304 × 3456 立绘出发，保留补全图、逐层 PNG、原画坐标、Web 绑定和原生模型。可以先体验表情，再跟到具体的图层和生成脚本。安装 [img2live2d Skill](../../skills/img2live2d/SKILL.md) 时只需复制技能目录。

**允许个人直播变现，禁止转售模型。** 代码与文档采用仓库的 [MIT 许可](../../LICENSE)。角色和模型适用[单独的素材许可](LICENSE-ARTWORK.md)。原项目由 Antigravity 制作，工具移植、回归和后续调整见[制作与第三方说明](CREDITS.md)。

![原版原生 MOC 离线渲染的 16 种表情](qa/native-expressions.png)

## Web Studio

在本目录运行以下命令。需要 Node.js 22+ 和支持 WebGL 2 的浏览器。浏览和操作模型无需安装 npm 依赖，也无需登录或提供 API 密钥。

```sh
node server.mjs
```

打开终端中的地址，默认是 [127.0.0.1:4174](http://127.0.0.1:4174/)。移动指针让角色跟随，点击下方表情，再用线框和拆件视图观察结构。直接双击 `index.html` 会受浏览器本地文件访问限制。端口冲突时，PowerShell 可运行 `$env:PORT=0; node server.mjs` 自动分配端口。

点击「说话预览」就能看口型变化，不需要摄像头和麦克风。两个设备都要主动开启。摄像头会联网加载 [MediaPipe 资源](CREDITS.md)，拒绝权限或离线时仍可使用手动控制和鼠标。

在 Web Studio 里快速左右转头再停下，可以观察发束和尾巴的回摆。前倾时留意袖子怎么跟着手肘弯曲，以及领口和腰带的接缝。Web 端沿用原有网格，通过分段权重、手肘约束和两个局部连接点控制形变。

## 动作检查

[当前 Web 绑定对照](qa/binding.json)在相同的动作输入下比较开启和关闭上述调整时的网格。827 个采样中，常态和受检五官顶点的位置保持一致，领口、腰线两处连接点的最大相对偏移均小于 0.01 个原画像素。测试范围和重跑命令见[验证记录](qa/README.md)。

原版的[动态片段](qa/motion-details.mp4)、[六处局部对照](qa/seams-before-after.mp4)和[后发与手部常态对照](qa/neutral-check.jpg)保留作历史参考。

## VTube Studio

下载并解压 [kouhai_v3_VTS_share.zip](vts/kouhai_v3_VTS_share.zip)。将其中的 `kouhai_v3` 整个文件夹放进 VTube Studio 的 `Live2DModels`，重新加载模型。默认是面捕，另附鼠标配置和热键表。小键盘 0–9 已绑定，其余六个表情和两个饰品开关可自行绑定。更换表情前先取消上一个。

原生包包含 `.moc3`、三张 4096² 贴图、物理、表情和跟踪配置。没有可编辑的 `.cmo3` 工程。离线验证结果和实机测试范围见[原生构建说明](vts_pipeline/README.md)。

## 从一张立绘到两套运行文件

| 需要查看的内容 | 本目录中的入口 |
| --- | --- |
| 原画与已生成的素材 | [master_4k.png](assets/master_4k.png)、[43 份拆分与补全素材](assets/plates/)、[手掌补画](assets/hand_cel_source.png)、[名称映射](assets/nb3_v3_manifest.json)、[来源与哈希](source-credits.json) |
| 表情如何对齐 | [替换前的脸部与头发遮罩、定位点](assets/expression_inputs/)、[烘焙结果](assets/baked_expressions/)、[脚本](scripts/bake_expression_refs.py) |
| 拆件与绘制顺序 | [分组 PSD](assets/kouhai_commercial_200layers_4k.psd)、[图层索引](layers/index.json)、[逐层检查用绑定](layers/rig.json) |
| Web 运动 | [网格绑定](assets/rig_v3.json)、[求解器](src/engine/rig-solver.js)、[表情与交互](src/ui/studio.js) |
| 原生导出 | [打包脚本](vts_pipeline/build_vts_package.mjs)、[原生验证](vts/verification.json) |
| 版本与完整性 | [文件 SHA-256 清单](manifest.json)、[已知差异与复测命令](qa/README.md) |

265 个图层中有 259 个非空拆件和 6 个透明占位。`layers/rig.json` 按每个裁切框还原位置，适合独立检查像素。动态模型读取 `assets/rig_v3.json` 和 12 张图集。

## 复建与校验

从完整下载的示例开始。以下为 Windows PowerShell 命令。基础校验只依赖 Python 3.10+ 标准库。手掌和服装材质处理需要 Node.js 22+。完整构建使用 64 位 Python 3.10 和锁定版本的依赖，建议预留 24 GB 可用内存。

```powershell
python scripts/verify_example.py
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python scripts/rebuild_assets.py --out build/assets-release --layers
```

复建从归档输入和原画开始，不会重新调用图像生成服务。脚本输出分层 PSD、图集、绑定、表情、裁切图和索引，并逐项比较 297 个文件。输出目录必须是新目录。复核现有结果时给最后一行追加 `--check-only`。不同平台的图像编码差异可能改变文件哈希。

发束和尾巴另有两张权重表。下面的命令从本示例的网格和图集重新计算权重，在内存中与发布版逐项核对，再运行 Web 动作对照。

```sh
python scripts/hair_weights.py
python scripts/tail_build.py
npm run qa:binding
```

两个 Python 脚本默认从完整仓库读取 `../../skills/img2live2d/scripts/auto_rig.py`。单独下载示例时，给两条命令各追加 `--skill <img2live2d 目录>`。要查看生成的模块，可以追加 `--out build/weights`，已有同名文件会保留。

原生构建还需要 C11 编译器，Windows 已测试 MSVC x64 C++ Build Tools。运行 `npm run build:vts` 会使用示例内的 Web 资产生成 `export/vts/kouhai_v3_VTS_share.zip`。对比仓库预编译版与新构建版可运行以下命令。

```powershell
Get-FileHash vts/kouhai_v3_VTS_share.zip, export/vts/kouhai_v3_VTS_share.zip
```

## English quick start

Run `node server.mjs` here and open the printed URL in a WebGL 2 browser. For VTube Studio, extract the [runtime ZIP](vts/kouhai_v3_VTS_share.zip) and copy only `kouhai_v3` into `Live2DModels`. The ZIP includes English setup instructions. Use `python scripts/verify_example.py` to check the assets offline. The [layered PSD](assets/kouhai_commercial_200layers_4k.psd), artwork and models have [separate terms](LICENSE-ARTWORK.md). Personal livestream monetization is permitted. Resale of the model is prohibited.
