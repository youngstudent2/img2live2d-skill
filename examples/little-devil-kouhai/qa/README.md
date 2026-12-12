# 小恶魔学妹 · 验证记录

## v1.4.1 当前版本

在[完整示例目录](../)运行。使用 Python 3.10+ 和 Node.js 22+ 即可执行以下三项检查。

```sh
python scripts/verify_example.py
node scripts/check_binding.mjs
node scripts/dynamic_qa_gate.mjs
```

- [文件清单](../manifest.json)与[四个原生包的记录](../vts/verification.json)用于核对交付文件。每包有 23 个表情和两个独立饰品开关，标准 VTS 和 VBridger 各提供 2K、4K。使用方法见[模型选择与安装](../README.md#vtube-studio)。
- 极限姿势测试覆盖头身反向、扭身和摆动。袖子边缘变形后，前臂和袖口沿同一组重叠点跟随，避免单独校正造成错位。
- [Web 绑定报告](binding.json)按 60 Hz 采样。600 帧连续动作、23 个表情各 14 个采样和 3 次回正，共 925 帧。另以 0.01° 的步长在两侧各取 61 帧，检查发片是否跳动。报告对同一套求解器分别启用和关闭袖子校正、发束与尾巴链式变形和接缝约束，比较顶点与连接点。网格翻面按三角形和帧累计，计入透明边缘。
- 安装测试依赖后，运行 `node scripts/check_studio.mjs --showcase`。脚本启动独立的本机服务，点击全部 23 个按钮，用静音样本加载笑声检测器，再检查 SSR 演示从每个表情进入和退出，以及 60 Hz 和 30 Hz 下的两轮动作。结果在 `build/showcase/`。运行 `node scripts/check_braids.mjs . build/braids.json --strict` 可复查 631 组左右转头、俯仰和回摆姿势。
- 用 `node server.mjs` 打开 Web Studio，按[动作检查](../README.md#动作检查)验证表情切换、SSR 演示和说话预览。摄像头与麦克风需要分别授权。本地 [vision](../assets/vision/) 和 [audio](../assets/audio/) 提供推理所需的运行库和模型。
- 网格比较无法检查最终像素中的残影和抗锯齿。复核原生版时留意下段发片，离线采样仍检出带颜色的网格翻面。包含透明边缘的总翻面次数也有所增加，应结合实际画面判断。客户端面捕、热键触发与实时物理仍需实机复核。

## 历史画面与检查记录

以下图片、视频、数值和重跑命令对应 [v1.3.0 基线及更早轮次](https://github.com/youngstudent2/img2live2d-skill/tree/v1.3.0/examples/little-devil-kouhai/qa)。当时使用 Windows x64、Node.js 24.15.0、Python 3.10.10、Chromium 158.0.8127.108 和固定的 Python 依赖。历史数据用于对照拆件和动作变化。当前的 23 个表情及四个原生包请以本页首节为准。

[旧版动作前后对比](https://youngstudent2.github.io/img2live2d-skill/quality/#skinning)可以逐帧看发梢、袖口和尾巴。[旧版绑定报告](https://github.com/youngstudent2/img2live2d-skill/blob/v1.3.0/examples/little-devil-kouhai/qa/binding.json)包含 827 个采样。

[表情参考与 Web 实拍对照](expression-intent.jpg)每两格为一组，左边是 OpenAI Image 参考，右边是相同表情的 Web 采样。[两张参考板](guides/)覆盖 14 个预设，另两个预设可参考[单独的呲牙和嘟嘴输入](../assets/plates/expressions/)。参考图只用于看表情方向，不参与像素误差计算。

| 关注点 | 记录 | 结论 |
| --- | --- | --- |
| 动作中的细节 | [动态片段](motion-details.mp4) · [Web 指标](web.json) | Studio 和全身两个镜头各录制 16 个表情，每种 110 帧，共 3,520 帧。两组均未触发阻断条件。 |
| 嘴型与切换 | [大笑](vowelA-poses.jpg) · [鼓嘴](puff-poses.jpg) · [鼓嘴切入大笑](puff-to-vowelA.jpg) | 240 种有方向的不同表情切换，每种采 16 帧。全部采集完毕，人工只抽查部分画面。另检查大笑与其他表情双向切换的 30 组权重，以及模拟麦克风与相机驱动交接。 |
| 原工程与示例对照 | [局部对照图](seams-before-after.jpg) · [对照视频](seams-before-after.mp4) · [测量值](measurements.json) | 常态、前倾各 110 帧，每帧同时观察左右耳后、左右腰线、腰结、尾杆与卷发。220 张合成帧中有 185 张文件完全一样，其余画面的颜色和透明度各通道最大差均为 1/255。未检测到新增腰线漏底或轮廓越界。 |
| 拆件归属 | [材质检查](materials.json) | 94 处均通过，其中领口与项圈 28 处。原工程和示例的检查报告逐字节相同。 |
| 五官边界 | [1,000 组姿态摘要](boundaries.json) | 眼、眉、嘴、鼻和面颊贴花均未超出脸部。主睫毛和外眼线没有露出警告。泪滴等装饰另列，不计入五官越界。 |
| 衣服转动 | [衣身与蝴蝶结](garment-volume.json) | 235 组姿态中未出现蝴蝶结网格翻转或胸针滑动。原工程与示例的常态网格和 130 个头部图层位置一致。 |
| 原生模型 | [16 张表情](native-expressions.png) · [原生验证](https://github.com/youngstudent2/img2live2d-skill/blob/v1.3.0/examples/little-devil-kouhai/vts/verification.json) · [躯干与联动](https://github.com/youngstudent2/img2live2d-skill/blob/v1.3.0/examples/little-devil-kouhai/vts/tracking-diagnostics.json) | 使用同一组输入，比较 Web 与原生模型顶点。各类动作的误差、阈值与实机测试范围见[原生验证说明](../vts_pipeline/README.md)。 |

局部对照图和原有验收视频保留拆件修复时的记录。上表中的帧数按完整测试计算，视频只保留部分片段。

### 历史常态基准的变更

这次调整了后发和手部。以 `back_hair_core_L` 的原画坐标 `(648, 1047)` 为例，这个位置应当透明。它的 alpha 从[上次](previous-materials.json)的 252 变为[本次](materials.json)的 0。

先用[旧基准](previous-fixed-neutral.png)检查两个镜头。整张常态图的 RGB 平均绝对误差均为 0.30421/255，左右眼区和鼻口区中的最大值为 0.00056/255。原来的上限均为 1/255，本次未调整。[三图对照](neutral-check.jpg)从左到右为旧基准、新画面和放大四倍的色差。可对照[上次记录](previous-web.json)查看旧模型的结果。

确认通过后，取原工程独立渲染的常态图作为[新基准](fixed-neutral.png)。它与示例 Studio 主镜头常态图逐字节相同。再次跑 29 帧的快速检查，常态图的平均绝对误差为 0。

Web 中的麦克风与摄像头交接使用模拟输入。五官边界用 CPU 采样，无法复现 GPU 抗锯齿效果。实机面捕、热键和实时物理需要另行验证。

### 在 v1.3.0 上重跑历史检查

先按[基线复建说明](../README.md)取出 v1.3.0，进入该版示例根目录并准备 Python 环境。以下命令及帧数仅适用于该版。浏览器检查使用本机 Chrome 或 Chromium，可用 `CHROMIUM_PATH` 指定。原生渲染器使用 `CHROMIUM_EXECUTABLE_PATH`。视频报告还需要 PATH 中有 FFmpeg。指定输出目录时使用新目录，保留上一轮数据用于对照。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
npm test
npm run qa:studio -- --plates build/plates
npm run qa:drivers
npm run qa:pairs
node scripts/check_face_boundaries.mjs --out build/boundaries.json --strict-lashes
node scripts/check_garment_volume.mjs
npm run regress:expressions -- --out cook/motion --fps 16 --width 480 --height 640 --max-neutral-face-mae 1
```

`npm run verify` 只使用 Python 标准库检查素材哈希、PSD 格式、图层与原生 ZIP。`npm test` 检查绑定工具、像素检查器与 10 组动态约束。`qa:studio` 在临时本地端口打开网页，阻止外站请求，逐个点击 16 个表情，切换拆件和线框，检查两个下载入口，使用 `--plates` 时保存 45 张实拍。两个视频报告分别在 `cook/motion/report/index.html` 和 `cook/motion/overview/report/index.html`。

如需与旧图对照，给最后一条命令追加 `--neutral-reference qa/previous-fixed-neutral.png` 并另选输出目录。复测衣身时，可以在 `check_garment_volume.mjs` 后传入原工程目录，启用跨版本网格比较。

修改模型前先保存局部镜头的基线。修改后在相同帧率下复拍。下面的参数把新增腰线漏底、轮廓越界的容许增量设为零。对照另一个工程时，给第一条命令追加 `--model-root <原工程目录>`。

```sh
npm run regress:details -- --out cook/control --fps 16
npm run regress:details -- --out cook/candidate --baseline cook/control --fps 16 --extra-gap-pixels 0 --extra-outline-pixels 0
```

要复查后发坐标，可以在完整技能仓库下使用 `l2d inspect`，或单独在示例中执行材质测试。

```sh
node ../../skills/img2live2d/scripts/l2d.mjs inspect --rig layers/rig.json --pixel 648,1047
npm run qa:materials
```

### v1.3.0 的复建范围

复建从已保存的 43 份输入、手掌补画、立绘和表情定位材料开始。重新生成的 PSD、图集、绑定、拆件及索引等 297 个文件均与示例逐字节一致。`build/`、`cook/`、`export/` 和 `vts_pipeline/work/` 都是本地输出，不随示例分发。

更新该基线的素材后，应先复测，再由维护者执行 `python scripts/verify_example.py --write-manifest` 更新清单并审阅差异。日常校验无需重写清单。
