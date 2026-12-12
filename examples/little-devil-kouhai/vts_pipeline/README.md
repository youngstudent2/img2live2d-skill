# 小恶魔学妹 · VTube Studio 原生构建与复核

## v1.4.0 运行包

直接使用时，按跟踪方式和贴图大小选择模型。下载的 ZIP 内附备用鼠标配置、热键说明和[角色素材许可](../LICENSE-ARTWORK.md)。解压后，只把表中对应的整个模型文件夹放入 VTube Studio 的 `Live2DModels`。

| 跟踪方式 | 4K 模型 | 2K 模型 |
| --- | --- | --- |
| VTube Studio | [`kouhai_v3_live_braid`](../vts/kouhai_v3_VTS_share.zip) | [`kouhai_v3_live_braid_2k`](../vts/kouhai-vts-2k.zip) |
| VBridger 低幅输入 | [`kouhai_v3_vb_braid`](../vts/kouhai-vbridger.zip) | [`kouhai_v3_vb_braid_2k`](../vts/kouhai-vbridger-2k.zip) |

每款有独立 ID，包含 23 个表情与 2 个独立饰品开关，默认绑定小键盘 0–9 共 10 个按键。使用鼠标跟随前，先备份面捕配置。详见[安装和切换说明](../README.md#vtube-studio)。

在当前完整示例目录中运行 `python scripts/verify_example.py` 核对发行文件。[四包记录](../vts/verification.json)列出各自的 SHA-256、配置和贴图尺寸。四款共享同一份 MOC，每款附三张相应分辨率的贴图。原生模型的离线检查仍在下段发片检出带颜色的三角形翻面。计入透明边缘后，翻面采样总数有所增加。可见程度取决于视角和遮挡。实际面捕、按键触发及实时物理需在客户端中单独检查。

## v1.3.0 历史构建

本目录保留基础编译流程。v1.4.0 发行包还包含对图集、形变和跟踪配置的后续调整。直接运行旧脚本无法重建这四个包。以下构建、离线渲染和测量数据仅对应 [v1.3.0 基线](https://github.com/youngstudent2/img2live2d-skill/tree/v1.3.0/examples/little-devil-kouhai/vts_pipeline)。从仓库外的新目录取出该版本。

```sh
git clone --depth 1 --branch v1.3.0 https://github.com/youngstudent2/img2live2d-skill.git img2live2d-v130
cd img2live2d-v130/examples/little-devil-kouhai
```

### 从基线源码重建

在示例根目录运行。需要 Node.js 22 或更新版本、Python 3.10 或更新版本和 C11 编译器。Windows x64 已在 MSVC C++ Build Tools 2022 上验证，自动从 `cl` 或 `vswhere` 查找工具链。也可使用 x64 Native Tools 命令行。其他系统可通过 `CC` 指定 C 编译器，尚未实测。

```sh
python -m pip install numpy scipy Pillow
node vts_pipeline/build_vts_package.mjs
```

基线验证使用 Node.js 24.15.0、Python 3.10.10、NumPy 2.2.6、SciPy 1.15.3 和 Pillow 12.2.0。可通过环境变量 `PYTHON` 指定解释器路径。构建读取根目录的 `assets/rig_v3.json`、12 张原始图集、`assets/master_4k.png`、Web 求解器、衣物体积投影和表情定义，以及 `LICENSE-ARTWORK.md`。构建本身无需 npm 依赖或打开 VTS。

- `export/vts/kouhai_v3_VTS_share.zip` 是重建结果。它和 v1.3.0 仓库内的预编译 ZIP 分开存放。构建不会部署到 VTS，也不读取用户跟踪配置或认证信息。
- `vts_pipeline/work/` 保存中间绑定、编译工具、构建输入哈希及逐姿态报告 `kouhai_v3.parity_report.json`。这些文件可以重新生成。
- 265 个 Web 图层中移除 6 个 4×4 占位，拆分 1 个下颌轮廓为 3 片，追加 8 个金属高光，并将 5 个右腿袜带投影合并为 1 个保留独立网格的绘制对象，得到 265 个原生绘制对象和 3 张 4096² 图集。
- 原生 48 个参数包含 18 个物理输出。倾斜轴有 49 个采样点。鬓发在静态倾斜上加入摆动耦合项。原生物理文件包含 11 路独立的头发控制，每路单独连接根部和一个运动粒子，双马尾各用两个通道区分近端和远端。开关使用选择器的低两位，表情选择器禁用插值，以免切换时经过别的表情。

### 可选的离线可视复核

安装示例的 `playwright-core` 依赖并准备本机 Chromium。可通过环境变量 `CHROMIUM_EXECUTABLE_PATH` 指定可执行文件。每个命令读取刚构建的 MOC、原生顶点、绘制顺序、透明度、蒙版与贴图，在无头浏览器中渲染。只在本机回环地址上临时提供所需数据。

```sh
node vts_pipeline/render_native.mjs overview
node vts_pipeline/render_native.mjs expressions
node vts_pipeline/render_native.mjs locks
node vts_pipeline/render_native.mjs wrists
python vts_pipeline/verify_delivery.py
```

在 `vts_pipeline/work/render/` 查看四组图片，在 `vts_pipeline/work/verification.json` 查看摘要。[历史验证记录](https://github.com/youngstudent2/img2live2d-skill/blob/v1.3.0/examples/little-devil-kouhai/vts/verification.json)对应 v1.3.0 压缩包和[16 种原生表情](../qa/native-expressions.png)。复核脚本使用已发布控制映射和本次物理配置的规范化摘要，不依赖历史工程或本机跟踪配置。若有意调整热键、跟踪或物理，需重新核对对应摘要。

### 如何解读基线验证

原生求值采用 PurismCore 1.1.0 ABI v5。将形变后的顶点转换至 2304 × 3456 画布，再按相同输入与 Web 求解器对齐。以下结果对应 v1.3.0 的模型文件。

- 470 个样本中，394 个设置了指定范围内的顶点误差上限。其他 76 个用于诊断或专门检查，例如饰品透明度与鼠标角点的肩臂误差。没有触发阻断条件。
- 16 种表情各配 4 种饰品状态，共 64 组，面部最大偏差 0.25 像素。侧倾、转头和带鬓发摆动的连续输入各取 61 帧。单独侧倾最大可见顶点偏差 1.07 像素以内，单独转头 1.13 像素以内。
- 左侧发片在原画 (1004, 1400) 处共享连接点。向左侧倾至 −30° 时，两层在该点的偏差约 0.005 像素。右侧 (1421, 1400) 在侧倾 +15° 时的偏差约 0.31 像素。其余转角仍需看回放。
- 12 个手腕视角中，分别关闭左右原手部网格重新渲染，按任一 RGB 通道差值至少 12/255 计算可见像素。在 440 × 189 裁切图上，左手最少影响 74 个像素，右手最少 94 个。侧倾极限下，头发与头部会自然遮挡部分手腕。
- 三组头身反向等复合跟踪样本仍有偏差。右下转头时右前臂衣袖的最大顶点差约 29.77 像素。离线检查直接输入物理输出参数，未验证 VTS 实机的面捕、热键触发和实时物理积分。

### 衣物体积和头发动作

- 构建按 `src/engine/garment-volume.js` 投影衣物表面，躯干 Y 轴增设中间关键点。6 个俯仰中间角度的最大可见顶点偏差从 3.35 像素降至约 0.75 像素。
- 原生复核逐帧检查胸前蝴蝶结的 7 个网格，胸针与结点在 470 组姿态中的最大分离为 0 像素。与 Web 检查一致，忽略原始面积不足 0.5 平方像素的三角形。左侧飘带边缘出现 6 个翻转样本，均落在全透明区域。按 4096² 图集原始分辨率计入 2 像素滤波边界后，涉及绘制内容的翻转为 0。
- 构建自动执行 `node vts_pipeline/diagnose_hair.mjs`。可单独重跑，在 `vts_pipeline/work/hair-motion.json` 或验证记录的 `hairMotion` 中查看。脚本按 30 Hz 采样平滑转向与快速反转两条鼠标轨迹，各 286 帧，第 7 秒归零。每帧用相同的鼠标目标分别求值两次，一次使用 Web 弹簧产生的 11 路头发控制值，另一次将这些值置零，比较离线原生网格顶点的移动距离。此数值反映发片响应幅度，用于发现失效的绑定。
- 脚本另行检查物理文件的通道目标、粒子数量和远近端半径。上述轨迹未连接 VTS API，不含真实面捕平滑、客户端物理积分或实时帧率测量。

### 躯干转向与同向联动复测

构建还会执行 `node vts_pipeline/diagnose_tracking.mjs`，也可在示例根目录单独重跑。共 321 组附加输入，详见[诊断记录](https://github.com/youngstudent2/img2live2d-skill/blob/v1.3.0/examples/little-devil-kouhai/vts/tracking-diagnostics.json)。本地结果在 `vts_pipeline/work/tracking-diagnostics.json`，逐项细节在同目录的 `kouhai_v3.tracking_report.json`。

1. 只动躯干 X 轴，在 −28° 至 +28° 之间每 0.25° 检查一次，共 225 组。此前按 7° 间距采样，遗漏了 +10° 附近的翅膀、开衫变形。现在按 0.5° 采样后依据网格误差自适应保留关键点。+10° 处最大可见顶点误差从约 52.9 降至 0.73 像素。构建要求 ±10° 两点均不超过 1.5 像素，整段不超过 5 像素。实测整段峰值 4.10 像素，出现在 +9.75° 的左翼骨架。
2. 用默认面捕映射驱动头身同向转动，按头部水平幅度 ±10°、±20°、±30° 分别取 32 帧，同时改变俯仰和侧倾。手臂与躯干的最大顶点差依次约 7.71、8.47、9.77 像素，交付检查要求每组均低于 12 像素。全身最大可见顶点差为 7.71、8.95、17.04 像素，后两组峰值在翅膀。这里使用同步目标值，未模拟跟踪平滑、物理、口眼或摄像头噪声。

Web 版按肩、肘、腕的位置每帧计算袖子弯曲。原生包将发束、尾巴、接缝和袖子的形变烘进关键形。第一轮编译后，`sleeve-bake.mjs` 从原生模型读取顶点，为面捕的头身联动补上单轴无法表达的衣袖位移，再编译交付文件。

## 第三方源码

`purism/include/` 与 `purism/src/` 是 Sakura Motion Project 的 PurismCore C 源码，按随附的 [MIT 许可](purism/LICENSE) 分发。仅包含本机构建需要的头文件及实现。验证程序由 `purism/build.py` 从源码编译，未附带编译好的 Core 或官方 Cubism SDK。
