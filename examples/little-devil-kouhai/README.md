# 小恶魔学妹 · Little Devil Kouhai · v1.4.0

[原始立绘](assets/master_4k.png) · [265 层 PSD](assets/kouhai_commercial_200layers_4k.psd) · [四款 VTube Studio 模型](#vtube-studio) · [拆件](layers/) · [动态检查](qa/README.md) · [素材许可](LICENSE-ARTWORK.md)

这份示例从同一张 2304 × 3456 立绘出发，保留补全图、逐层 PNG、原画坐标、Web 绑定和原生模型。可以先体验表情，再跟到具体的图层和生成脚本。安装 [img2live2d Skill](../../skills/img2live2d/SKILL.md) 时只需复制技能目录。

**允许个人直播变现，禁止转售模型。** 代码与文档采用仓库的 [MIT 许可](../../LICENSE)。角色和模型适用[单独的素材许可](LICENSE-ARTWORK.md)。原画由 gpt-image-2 生成，原作与建模由 Antigravity 完成，Codex 负责后续调整与回归。详见[制作与第三方说明](CREDITS.md)。

本版包含更新后的 Web Studio 和四个预制原生包。两个运行环境均提供 23 个表情。Web 可用麦克风辅助识别笑声，原生端由 VTube Studio 或 VBridger 驱动。

## Web Studio

在本目录运行以下命令。需要 Node.js 22+ 和支持 WebGL 2 的浏览器。浏览和操作模型无需安装 npm 依赖，也无需登录或提供 API 密钥。

```sh
node server.mjs
```

打开终端中的地址，默认是 [127.0.0.1:4174](http://127.0.0.1:4174/)。移动指针让角色跟随，点击下方表情，再用线框和拆件视图观察结构。直接双击 `index.html` 会受浏览器本地文件访问限制。端口冲突时，PowerShell 可运行 `$env:PORT=0; node server.mjs` 自动分配端口。

点击「说话预览」可以先看自然开闭嘴，无需连接设备。「摄像头面捕」和「麦克风口型」分别请求权限。Web Studio 从本机的 [vision](assets/vision/) 和 [audio](assets/audio/) 目录加载面捕与笑声识别所需的模型和运行库。拒绝权限后仍可用鼠标和手动控制。

## 动作检查

1. 先点「哀·流泪」，再切到「SSR 演示」。观察吐舌、大笑、鼓嘴和开心，检查泪痕是否消退，留意鼓嘴的歪头角度和大笑时的下巴位置。
2. 切到「说话预览」，观察嘴型能否自然回到闭合，再切回鼠标跟随。快速左右转头并停住，检查两侧发带下的辫纹是否连续，观察前发和尾巴的回摆。
3. 让头身反向转动，查看项圈后缘、领口、腋下和腰带连接处。切换深浅底色，检查发梢和胸针周围有没有白边或残影。

[当前 Web 绑定报告](qa/binding.json)比较同一套输入下的链式变形、袖子校正和接缝约束。见[验证记录](qa/README.md)了解覆盖范围及重跑方法。早期的 16 表情片段与原生截图单独保留作历史对照。

## VTube Studio

先按跟踪方式选包。2K 和 4K 指每张贴图的分辨率。两种分辨率使用相同的模型网格，显存有限时可从 2K 开始。

| 跟踪方式 | 4K 下载与模型目录 | 2K 下载与模型目录 |
| --- | --- | --- |
| 标准 VTube Studio | [`kouhai_v3_live_braid`](vts/kouhai_v3_VTS_share.zip) | [`kouhai_v3_live_braid_2k`](vts/kouhai-vts-2k.zip) |
| VBridger 低幅输入 | [`kouhai_v3_vb_braid`](vts/kouhai-vbridger.zip) | [`kouhai_v3_vb_braid_2k`](vts/kouhai-vbridger-2k.zip) |

1. 解压选中的 ZIP，将表中对应的整个模型目录放入 VTube Studio 的 `Live2DModels`，再在客户端选择同名模型。四款的模型 ID 各自独立，可并排保留。
2. 每包有 23 个表情和 2 个饰品开关。默认用小键盘 0–9 触发 10 个表情，其他动作可自行绑定。切换前先取消上一个表情。具体分配见包内的 `导入与热键说明.txt`。
3. 默认启用面捕配置。使用鼠标跟随时，先退出该模型并备份其 `.vtube.json`，再用 `备用配置_鼠标跟随` 下的同名文件替换。还原时换回备份。

每包附素材许可，包含 `.moc3`、三张贴图、物理及跟踪配置。可编辑的 `.cmo3` 工程不在发行包内。离线检查范围和已知局限见[原生模型说明](vts_pipeline/README.md)。

## 从一张立绘到两套运行文件

| 需要查看的内容 | 本目录中的入口 |
| --- | --- |
| 原画与已生成的素材 | [master_4k.png](assets/master_4k.png)、[43 份拆分与补全素材](assets/plates/)、[手掌补画](assets/hand_cel_source.png)、[名称映射](assets/nb3_v3_manifest.json)、[来源与哈希](source-credits.json) |
| 表情如何对齐 | [替换前的脸部与头发遮罩、定位点](assets/expression_inputs/)、[烘焙结果](assets/baked_expressions/)、[脚本](scripts/bake_expression_refs.py) |
| 拆件与绘制顺序 | [分组 PSD](assets/kouhai_commercial_200layers_4k.psd)、[图层索引](layers/index.json)、[逐层检查用绑定](layers/rig.json) |
| Web 运动 | [网格绑定](assets/rig_v3.json)、[求解器](src/engine/rig-solver.js)、[表情与交互](src/ui/studio.js) |
| 原生导出 | [原生包与历史构建说明](vts_pipeline/README.md)、[四包清单](vts/verification.json) |
| 版本与完整性 | [文件 SHA-256 清单](manifest.json)、[已知差异与复测命令](qa/README.md) |

PSD 和 `layers/` 保存绘制阶段的 265 个图层，其中 259 个为非空拆件，6 个为透明占位。`layers/rig.json` 按裁切框还原位置，适合检查原始拆件。后续的去重、补色和接缝处理直接作用于打包图集。查看最终效果时，Web 端请使用 `assets/rig_v3.json`、12 张图集和随附求解器，原生端请加载相应的模型包。

## 复建与校验

在 v1.4.0 的完整示例目录运行下列命令。第一条用 Python 3.10+ 标准库检查文件清单与预制包，第二条用 Node.js 22+ 复核 Web 网格。单独的 Web 下载包只包含运行页面所需的文件。

```sh
python scripts/verify_example.py
node scripts/check_binding.mjs
```

### 复建 v1.3.0 基线

[历史构建脚本及输入](https://github.com/youngstudent2/img2live2d-skill/tree/v1.3.0/examples/little-devil-kouhai)用于研究初始拆件、权重与原生编译。后续对图集、绑定及跟踪配置的调整已包含在 v1.4.0 运行文件中。旧版脚本无法逐字节重建新版 Web 或四个原生包。

从仓库外的新目录运行以下 PowerShell 命令，单独获取 v1.3.0。也可下载[该版完整工程](https://github.com/youngstudent2/img2live2d-skill/releases/download/v1.3.0/kouhai-full-project.zip)，解压后进入 `examples/little-devil-kouhai`。完整构建使用 Node.js 22+、64 位 Python 3.10 和锁定版本的依赖，建议预留 24 GB 可用内存。

```powershell
git clone --depth 1 --branch v1.3.0 https://github.com/youngstudent2/img2live2d-skill.git img2live2d-v130
Set-Location img2live2d-v130/examples/little-devil-kouhai
python scripts/verify_example.py
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python scripts/rebuild_assets.py --out build/assets-release --layers
```

复建使用归档输入与原画，无需重新调用图像生成服务。最后一步在新目录生成分层 PSD、图集、绑定、表情、裁切图和索引，并逐项核对 297 个基线文件。检查已有输出时，在最后一条命令后追加 `--check-only`。图像编码差异可能影响文件哈希。

继续在 **v1.3.0** 的同一目录中复算发束和尾巴权重，运行历史 Web 动作对照，最后编译旧版原生模型。原生编译步骤需要 C11 编译器，Windows 可用 MSVC x64 C++ Build Tools。详见[历史构建与复核](vts_pipeline/README.md)。

```powershell
python scripts/hair_weights.py
python scripts/tail_build.py
npm run qa:binding
npm run build:vts
Get-FileHash vts/kouhai_v3_VTS_share.zip, export/vts/kouhai_v3_VTS_share.zip
```

两个权重脚本默认读取 `../../skills/img2live2d/scripts/auto_rig.py`。单独使用示例时，可给两条命令各追加 `--skill <img2live2d 目录>`。可用 `--out build/weights` 将生成的模块保存到新目录。

## English quick start

Run `node server.mjs` here and open the printed URL in a WebGL 2 browser. Web Studio loads its face and audio models locally. Choose a [VTube Studio or VBridger package](#vtube-studio), then copy only the model folder named in the table into `Live2DModels`. Each ZIP includes English instructions, 23 expressions, two accessory toggles and a backup mouse profile.

Use `python scripts/verify_example.py` in the full project to verify v1.4.0. The PSD and layer files preserve the original drawing stage. The [v1.3.0 build](https://github.com/youngstudent2/img2live2d-skill/tree/v1.3.0/examples/little-devil-kouhai) predates the final texture and rig adjustments. The [artwork and model terms](LICENSE-ARTWORK.md) allow monetized personal livestreams and prohibit reselling the model.
