**把一张立绘变成会动的 Live2D。** [在线体验](https://youngstudent2.github.io/img2live2d-skill/demo/) · [观看 18 秒演示](https://youngstudent2.github.io/img2live2d-skill/showcase.mp4) · [安装步骤](https://github.com/youngstudent2/img2live2d-skill/tree/{{tag}}#快速开始)

**制作新模型需要 Nano Banana 3。** 自动拆件、补画时，请使用 Antigravity 或自行接入支持该模型的图像编辑 API。Skill 不含模型权限、密钥或额度。

### 本版更新

v1.4.1 是本轮正式版。v1.4.0 标签仅用于测试。最终版修正了极限扭身时袖口与上臂的相对滑动，并将极限姿势测试加入发布流程。

- [动态图层检查](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/docs/tools.md#动态接缝与图层归属)新增两个工具。用独立图层和遮罩找出多余或缺失的笔画，用动作轨迹定位领口、衣袖和饰品分离最严重的一帧。
- 小恶魔学妹有 [23 种表情](https://youngstudent2.github.io/img2live2d-skill/expressions/)。本地 Web Studio 的 SSR 演示沿用手动面板的大笑、鼓嘴等预设，修正转头时的发辫重影、颈带接缝、衣袖和胸针。
- Web 包内置面捕与笑声识别资源，可以离线使用。摄像头和麦克风分别授权。只看口型时点「说话预览」即可。
- 标准 VTS 和 VBridger 各提供两种贴图尺寸。选择一份，解压后将其中的模型目录放进 `Live2DModels`。保留旧版和已有调校，切换到新模型后再试热键。

[验证记录与限制](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/examples/little-devil-kouhai/qa/README.md)覆盖 925 帧 Web 绑定测试和四个原生包的离线校验。原生下段发片仍有少量网格翻面记录，本版未进行真人面捕验收。PSD 和素材包保留原始分层，最终运行时修正在 Web 与原生包中。

安装 Skill 只需下载第一项。体验现成示例无需 API。

| 下载 | 内容 |
| --- | --- |
| [Skill](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/img2live2d-skill.zip) | 解压后把 `img2live2d` 文件夹放进助手的技能目录。 |
| [VTube Studio · 4K](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-vts.zip) | 常规面捕。模型目录 `kouhai_v3_live_braid`。 |
| [VTube Studio · 2K](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-vts-2k.zip) | 适合需要较小贴图的设备。 |
| [VBridger · 4K](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-vbridger.zip) | 使用 VBridger 输入时选择。 |
| [VBridger · 2K](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-vbridger-2k.zip) | VBridger 跟踪配置，较小贴图。 |
| [Web Studio](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-web.zip) | 在 `kouhai-web` 目录运行 `node server.mjs`，需要 Node.js 22+ 和 WebGL 2。 |
| [分层 PSD](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-psd.zip) | 原画和 265 层分组 PSD。 |
| [制作素材](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-materials.zip) | 原画、拆件、补画、遮罩、表情参考与定位数据。 |
| [完整工程](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-full-project.zip) | 仓库源码、四款模型、示例素材、基础版构建脚本与检查记录。 |

Skill、代码和文档采用 [MIT 许可](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/LICENSE)。[角色素材许可](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/examples/little-devil-kouhai/LICENSE-ARTWORK.md)允许个人直播变现，**禁止转售模型**。原生模型为运行时 `.moc3`，不含 Cubism Editor 的 `.cmo3` 工程。

### English

v1.4.1 is the public release. It also fixes sleeve alignment at extreme torso angles and tests that motion before packaging. The earlier v1.4.0 tag was used for testing.

[Explore 23 expressions](https://youngstudent2.github.io/img2live2d-skill/expressions/index.en.html). Local Studio shares poses between the expression panel and automatic showcase, keeps braids attached through turns and includes offline camera and laughter detection. Two new checks cover [layer ownership](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/skills/img2live2d/references/15_layer_ownership_and_showcase.md) and [moving contacts](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/skills/img2live2d/references/14_motion_contacts.md).

Choose one native model from the table above. Standard VTS and VBridger both come with 4K or 2K textures. Each ZIP includes hotkey instructions, a fallback mouse profile and artwork terms. Native verification used offline playback. Some lower hair mesh folds remain at extreme angles. The original PSD and layer sources precede runtime adjustments.

**Creating a model requires Nano Banana 3 through Antigravity or an API with image editing support.** The skill includes no model access, keys or credits. The ready-made demo works without an API.

[Install the skill](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/README.en.md#quick-start) using `img2live2d-skill.zip`. The other downloads contain the Little Devil Kouhai example. Use `kouhai-vts.zip` for VTube Studio, `kouhai-web.zip` for local playback, `kouhai-psd.zip` for the layered illustration or `kouhai-materials.zip` for individual parts and source images. The full project includes the tracked repository, runtime files and base build scripts.

The native model ships as `.moc3`. No editable `.cmo3` is included. The [artwork terms](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/examples/little-devil-kouhai/LICENSE-ARTWORK.md) allow monetized personal livestreams and **prohibit model resale**.

[SHA-256 校验值 / Checksums](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/SHA256SUMS.txt) · [制作与署名 / Credits](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/examples/little-devil-kouhai/CREDITS.md)
