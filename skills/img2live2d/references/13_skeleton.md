# 自动骨骼、蒙皮与接缝 / Skeletons and seams

## 先看一束鬓发

在 `layers.json` 把单独的透明发束标为 `"role": "hair"`，尾巴标为 `"role": "tail"`。有脸底的 Studio 工程会在构建时沿透明轮廓内侧找中轴，为每个网格顶点计算相邻两节的权重。数据写入 `web/rig.json` 的 `binding.skeleton`，原图和拆层文件保持不变。没有脸底的工程可以显式指定链。

```sh
node scripts/l2d.mjs build-web --project ../character
node scripts/l2d.mjs skeleton-audit --project ../character --out ../character/skin-check.json --preview ../character/skin.html
node scripts/l2d.mjs verify-studio --project ../character --out ../character/check-01
```

检查构建输出的 `boneSegments`、`gluePairs` 和 `bindingWarnings`。发束通常分 4 节，尾巴 8 节，飘带 3 节。宽大的刘海、多叉后发和互相分离的素材容易误绑。自动识别不可靠时保留原有驱动并给出提示。检查后可拆层、手画中心线，或对该层关闭骨骼。不要将整张头皮和发髻一起绑成发束。

直接打开 `skin.html`，暂停后切换「基础驱动」和「蒙皮与连接」，比较同一帧。可以单独放大某一层，检查发根、肘部或接缝。默认播放几何测试姿态。要回放实际录制的输入，生成另一个文件。

```sh
node scripts/l2d.mjs skeleton-audit --project ../character --preview ../character/take.html --trajectory ../character/check-01/motion-audit/trajectory.json
```

轨迹只改变预览的播放内容，数字报告始终使用同一组固定检查。离线 HTML 内含图集和绑定数据，按角色素材的授权范围使用和分享。

## 指定根部、手臂和连接点

把以下字段合并进 `layers.json` 的顶层。替换图层 ID 和坐标，在实际图上确认每个落点。

```json
{
  "skeleton": {
    "chains": {
      "side_lock": {"root": [0.38, 0.05], "segments": 5, "strength": 0.8},
      "hair_cap": false,
      "bow_strip": {"kind": "ribbon", "root": [0.5, 0.04]},
      "arm": {"kind": "arm", "points": [[0.25, 0.08], [0.69, 0.5], [0.55, 0.96]]}
    },
    "glues": [
      {"a": "neck", "b": "shirt", "points": [[0.3, 0.87], [0.7, 0.87]], "weightB": 0.8, "radius": 0.35}
    ]
  }
}
```

- 坐标原点在裁去透明边缘后的 **图层包围盒左上角**，右下角是 `[1,1]`。读取 `web/rig.json` 的 `bbox` 复核。原有的 `drive.pivot` 仍用画布像素。若它落在图层范围内，自动提取时会优先沿用，显式 `root` 优先级更高。
- `chains` 接受 `hair`、`tail`、`ribbon`、`arm`。用 `role: "body"` 或 `"custom"` 等现有图层角色，再以 `kind` 指定飘带或手臂。可以指定根部让程序追踪，也可以从根到梢列出完整的 `points`。两种写法互斥。一般链允许 2 到 16 节，`strength` 为 0 到 2，默认 1。整个工程可用 `"skeleton": {"enabled": false}` 退回原驱动。
- 手臂使用肩、肘、腕三点。双关节 IK 在肩部局部空间内根据左右和上下跟随量设定腕部目标，保留原始弯肘方向，并把目标限制在可达范围。手放在头后或抓住固定物时，还要检查手部接触面。当前没有手部追踪输入。
- `glues` 由制作者指定。每个点以 **A 层** 的包围盒为基准，程序会在 B 层的同一画布位置插入对应顶点。两层都要有实际覆盖，每个顶点只能有一个配对，每层最多 32 个点。避免将原本要滑动的发梢粘在脸上。
- `weightB` 是 B 对接缝的影响比例。0 保留 A，1 保留 B，默认两侧各一半。`radius` 控制周围顶点跟随范围，以每侧自己的长边为单位，允许大于 0 且不超过 2。遇到牵拉或翻面，先核对落点、覆盖范围和部件运动方向，再调整范围。遮挡处缺画仍需补图。

## 动态检查和导出

注意连续运动中突然跳动的整束头发。对可疑角度双向细扫，固定物理输入并记录每帧顶点最大位移。小恶魔学妹的左刘海在约 −19° 处曾出现跳动，两个相邻姿态的三角形方向都正确。原因是面积限制器在二次方程的两个根重合时突然解除。先检查真正要绘制的姿态，需要减小整束权重时，再检查沿途所有三角形。示例的 `scripts/check_binding.mjs` 同时检查左右倾斜、回正、袖口、尾巴和两处衣物连接点。

小恶魔学妹的 V3 工程使用贴合原画的预计算权重和跨图层锚点，原生包把这些位移烘进关键形。新工程在绑定清单里明确指定的 `glues` 才会写入原生 Glue。两种导出都不生成可编辑的 Cubism Editor 骨骼工程。

`skeleton-audit` 用 79 个固定输入检查斜向转动、急停反向、停留和归零。逐三角形检查链和连接网格的方向，在相同姿态下开关滞后，按三角形插值测量根部漂移和末端响应。没有骨骼或接缝时会提示无可测对象。报告文件需选择新路径。浏览器的 `rig-audit` 也会运行这组检查。几何通过后还要看两种镜头的 1× 和 0.25× 回放，检查发丝断层、领口露底、边缘抖动和手腕脱离。

```sh
node scripts/vts/build_vts.mjs --project ../character --rig web/rig.json --model character --master ../character/assets/master.png --work ../character/qa/native --pack-zip --parity-check
```

Use a trusted local build. The VTS baker evaluates its adjacent `binding.js`. When both project formats are present, specify the project-relative `--rig web/rig.json`. The original V3 path remains available. Web solves adjacent-link skinning and two-link IK in real time. The native exporter samples those deformations into Cubism keyforms, writes paired vertices as native Glue and drives lag using two shared physics channels. It produces runtime assets. Editable Cubism Editor projects are outside the scope of this export. No external skeleton runtime is required.

Inspect `export/vts/_vts_build_report.json` for `plan.solver = web_studio`, `glueGroups`, `gluePairs`, `parity.glueGapPx`, `parity.lagPoseCount`, `gates` and the backend. With pins, the maximum gap must stay below 0.01 model pixels. A JS-only evaluator cannot confirm native binary behavior. Core verification does not measure the actual client's tracking and physics. Follow [live VTS testing](06_live_vts_motion.md) separately.
