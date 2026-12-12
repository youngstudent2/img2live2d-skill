# 小恶魔学妹 · Little Devil Kouhai

[原始立绘](assets/master_4k.png) · [265 层 PSD](assets/kouhai_commercial_200layers_4k.psd) · [VTube Studio 模型](vts/kouhai_v3_VTS_share.zip) · [拆件](layers/) · [动态检查](qa/README.md) · [素材许可](LICENSE-ARTWORK.md)

这份示例从同一张 2304 × 3456 立绘出发，保留补全图、逐层 PNG、原画坐标、Web 绑定和原生模型。可以先体验表情，再跟到具体的图层和生成脚本。安装 [img2live2d Skill](../../skills/img2live2d/SKILL.md) 时只需复制技能目录。

**允许个人直播变现，禁止转售模型。** 代码与文档采用仓库的 [MIT 许可](../../LICENSE)。角色和模型适用[单独的素材许可](LICENSE-ARTWORK.md)。原项目由 Antigravity 制作，工具移植、回归和后续调整见[制作与第三方说明](CREDITS.md)。

![从原生 MOC 离线渲染的 16 种表情](qa/native-expressions.png)

## Web Studio

在本目录运行以下命令。需要 Node.js 22+ 和支持 WebGL 2 的浏览器。浏览和操作模型无需安装 npm 依赖，也无需登录或提供 API 密钥。

```sh
node server.mjs
```

打开终端中的地址，默认是 [127.0.0.1:4174](http://127.0.0.1:4174/)。移动指针让角色跟随，点击下方表情，再用线框和拆件视图观察结构。直接双击 `index.html` 会受浏览器本地文件访问限制。端口冲突时，PowerShell 可运行 `$env:PORT=0; node server.mjs` 自动分配端口。

摄像头与麦克风需要用户主动开启。摄像头会联网加载 [MediaPipe 资源](CREDITS.md)，拒绝权限或离线时仍可使用手动控制和鼠标。Web 端使用项目自带的图层和网格求解器。

## 动作检查

想先看角色转头时头发和衣服怎么动，可以看[动态片段](qa/motion-details.mp4)或[六处局部对照](qa/seams-before-after.mp4)。这次用两个镜头测试了 16 个表情，并检查了 240 种表情切换。后发和手部调整前后的画面见[常态对照图](qa/neutral-check.jpg)。检查结果、测试范围和复测命令见[验证记录](qa/README.md)。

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

原生构建还需要 C11 编译器，Windows 已测试 MSVC x64 C++ Build Tools。运行 `npm run build:vts` 会使用示例内的 Web 资产生成 `export/vts/kouhai_v3_VTS_share.zip`。对比仓库预编译版与新构建版可运行以下命令。

```powershell
Get-FileHash vts/kouhai_v3_VTS_share.zip, export/vts/kouhai_v3_VTS_share.zip
```

## English quick start

Run `node server.mjs` here and open the printed URL in a WebGL 2 browser. For VTube Studio, extract the [runtime ZIP](vts/kouhai_v3_VTS_share.zip) and copy only `kouhai_v3` into `Live2DModels`. The ZIP includes English setup instructions. Use `python scripts/verify_example.py` to check the assets offline. The [layered PSD](assets/kouhai_commercial_200layers_4k.psd), artwork and models have [separate terms](LICENSE-ARTWORK.md). Personal livestream monetization is permitted. Resale of the model is prohibited.
