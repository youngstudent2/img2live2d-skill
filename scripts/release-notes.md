**把一张立绘变成会动的 Live2D。** [在线体验](https://youngstudent2.github.io/img2live2d-skill/demo/) · [观看 18 秒演示](https://youngstudent2.github.io/img2live2d-skill/showcase.mp4) · [安装步骤](https://github.com/youngstudent2/img2live2d-skill/tree/{{tag}}#快速开始)

**制作新模型需要 Nano Banana 3。** 自动拆件、补画时，请使用 Antigravity 或自行接入支持该模型的图像编辑 API。Skill 不含模型权限、密钥或额度。

**原版 Studio 随 Skill 一起安装。** [使用指南](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/docs/tools.md#studio) · [动态验收](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/skills/img2live2d/references/11_studio_delivery.md)

- 直接运行「小恶魔学妹」的原版工作台。新角色也能跟随鼠标、自动眨眼、录制演示视频，按住 Alt 点击可定位图层。
- 基础绑定加入左右眼遮罩、眼睑、口腔和头部局部网格。实际效果取决于分层与补画质量。
- `verify-studio` 依次检查真实鼠标操作、眼口形变和双镜头连续运动。可以慢放或跳转到出错帧。
- `delivery-gate` 核对构建文件和复核记录。缺项保留预览状态，PSD 与原生模型单独验收。

安装 Skill 下载第一项。其余五项是「小恶魔学妹」的示例文件，体验现成模型无需 API。此版保留原有示例模型。

| 下载 | 内容 |
| --- | --- |
| [Skill](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/img2live2d-skill.zip) | 解压后把 `img2live2d` 文件夹放进助手的技能目录。 |
| [VTube Studio](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-vts.zip) | 将 `kouhai_v3` 放进 `Live2DModels`。内含 16 种表情、按键说明和备用鼠标配置。 |
| [Web Studio](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-web.zip) | 在 `kouhai-web` 目录运行 `node server.mjs`，需要 Node.js 22+ 和 WebGL 2。 |
| [分层 PSD](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-psd.zip) | 原画和 265 层分组 PSD。 |
| [制作素材](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-materials.zip) | 原画、拆件、补画、遮罩、表情参考与定位数据。 |
| [完整工程](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/kouhai-full-project.zip) | 该版本的全部源码、示例、素材、复建脚本与检查记录。 |

Skill、代码和文档采用 [MIT 许可](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/LICENSE)。[角色素材许可](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/examples/little-devil-kouhai/LICENSE-ARTWORK.md)允许个人直播变现，**禁止转售模型**。原生模型为运行时 `.moc3`，不含 Cubism Editor 的 `.cmo3` 工程。

### English

Start from your own artwork with [project setup](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/skills/img2live2d/references/10_project_and_studio.md), resumable plate generation, layered PSD and Web previews. Record motion for playback and check mixed poses before VTS export. The example model is unchanged.

**Creating a model requires Nano Banana 3 through Antigravity or an API with image editing support.** The skill includes no model access, keys or credits. The ready-made demo works without an API.

[Install the skill](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/README.en.md#quick-start) using `img2live2d-skill.zip`. The other downloads contain the Little Devil Kouhai example. Use `kouhai-vts.zip` for VTube Studio, `kouhai-web.zip` for local playback, `kouhai-psd.zip` for the layered illustration or `kouhai-materials.zip` for individual parts and source images. The full project includes all tracked files and the rebuild scripts.

The native model ships as `.moc3`. No editable `.cmo3` is included. The [artwork terms](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/examples/little-devil-kouhai/LICENSE-ARTWORK.md) allow monetized personal livestreams and **prohibit model resale**.

[SHA-256 校验值 / Checksums](https://github.com/youngstudent2/img2live2d-skill/releases/download/{{tag}}/SHA256SUMS.txt) · [制作与署名 / Credits](https://github.com/youngstudent2/img2live2d-skill/blob/{{tag}}/examples/little-devil-kouhai/CREDITS.md)
