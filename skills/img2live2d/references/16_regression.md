# 从出错的一帧追到原图层

[试用 T1 示例 · Q版 Gemini娘](https://youngstudent2.github.io/img2live2d-skill/t1/)。移动鼠标到画布上方，再移向两侧。切换闭眼、单眨眼，观察外眼角、下巴和领口。示例使用 103 层、6 个表情。图层 ID、位置和曲线仅适用于这个角色。

下文命令从 Skill 目录运行。每次重建使用新的证据目录。保存初始工程、补图回执和原始回放。不要用调小动作幅度、隐藏整组或合并整张脸来消除失败。

## 1. 先定义要保住的接缝

~~~sh
node scripts/l2d.mjs build-web --project ../character
node scripts/l2d.mjs surface-plan --project ../character --out ../character/qa/candidates01.json
~~~

看建议区域的原图、遮挡层和移开后的底层。在 `qa_profile.json` 里加入核过的 `ownershipChecks` 和 `zones` 中的 `z_order`，保留原来的覆盖区与连接点。检查真实的下颌、颈侧、衣领、头发根部与末端，优先选在运动中确实应该交叠的部分。覆盖区能抓到洞，但完全不透明的旧轮廓也可能在那里。确认材质、前后关系和露出区。不要整批接受候选。两层在某些角度本来应该分开时，避免设置永久重叠约束。

~~~sh
node scripts/l2d.mjs inspect --rig ../character/web/rig.json --profile ../character/qa_profile.json --ownership --out ../character/qa/hidden01
node scripts/l2d.mjs verify-studio --project ../character --out ../character/qa/take01
~~~

`verify-studio` 先跑已保存的坏帧，再用同一构建检查默认鼠标跟随、绑定、动态回放和 WebGL 接缝。保留 `snapshot/`、`motion-audit/` 和 `sweep-motion/`。快照可能含原画，勿当作公开演示目录。

## 2. 闭眼和抬头必须动着看

- 左右眼分开验。正视、看向两侧、侧转抬头时都做睁眼 → 半闭 → 快闭 → 闭合 → 睁开，再左右单眨和笑眼。看 `half.png`、`closing.png`、`blink.png`、`winkL.png`、`winkR.png`，逐帧看交替时是否有两条线、睫毛尖跳动、眼白漏出或虹膜从下缘穿过。
- 隐藏眼睛整组单看脸底、侧发和刘海。取原画颜色时把睫毛、眼白、虹膜与高光排除在头发之外。反向检查睫毛中有没有夹带发尖。不能让眉毛带着原画矩形贴片移动。睫毛尾要连在同一笔上，保留原稿的粗细、方向和颜色。普通闭眼顺脸颊下弯，笑眼可上弯，避免两种状态都压成直线。
- 在 `layers.json` 为两眼各放一张贴合原画的闭眼层。下例只列左眼，右眼使用自己的位置、文件和 `side`。`lidSmile` 控制笑眼中段上提，值为眼白高度的比例（0 到 0.5）。未填时保留手绘曲线。示例的 0.4 需要按角色调。原有睫毛、眼白、虹膜仍要保留。PSD 初始隐藏闭眼图和张嘴口腔，运行时启用。

~~~json
{"id":"eye_L_closed","role":"lid","side":"L","group":"Eyes","file":"layers/eye_L_closed.png","x":249,"y":421,"visible":true,"psdVisible":false,"drive":{"lidSmile":0.4}}
~~~

- `rig-audit` 里的 `eyelid-stroke-L/R` 检查笔形、单侧控制和交替，`lash-ghost-L/R` 检查原眼线位置的残影。出现失败先看报告里的图层，再看原始 PNG 的透明边缘。
- 抬头时沿左右颈侧移动取样。下颌描线只留在随脸运动的那一层。脸底向颈部收窄，颈部向上留重叠，颜色接到现有阴影。移开下巴单看领片与脖子。领片蒙版膨胀后，要沿衣领重新裁边，防止把旧下巴也带进去。最后测左右抬头、低头、头身反向、快速折返和回中。

## 3. 留下可以重放的坏帧

先在回放上读出相机、帧号和像素位置。以下坐标来自旧示例，新的工程必须换成自己的取样点和图层名。

~~~sh
node scripts/l2d.mjs inspect-frame --project ../character --qa ../character/qa/take01 --frame 414 --camera close-up --box 176,275,12,10 --grid 5 --out ../character/qa/hits01.json
node scripts/l2d.mjs inspect-frame --project ../character --qa ../character/qa/take01 --frame 414 --camera close-up --point 180,279 --save-case ../character/qa/regressions/chin-left --forbid collar_white_L --padding 11 --assert-radius 11
~~~

- 用 `--matrix` 读表情矩阵。重建后要读原构建，用 `--archive` 和该次回放中的快照。按原始渲染坐标、源 UV、纹理 RGBA、遮挡贡献定位。压缩回放图的颜色可能有少许误差。
- `--expect` 指明预期可见层，`--forbid` 指明不应出现的层。先证实旧版本会失败。左右、不同材质分开保存。`--padding` 只保留前后文，默认只断言所选帧。确认前后 11 帧都适用同一规则时，才加 `--assert-radius 11`。正常眨眼期间像素所属层会变。
- 修图层、重新打包，先重跑短片。

~~~sh
node scripts/l2d.mjs build-web --project ../character
node scripts/l2d.mjs retest --project ../character --cases ../character/qa/regressions --out ../character/qa/retest02
node scripts/l2d.mjs verify-studio --project ../character --out ../character/qa/take02
~~~

打开每个案例的 `clip.html` 看同一动作修前修后。若 `firstFailure` 仍在或 `baselineUnchanged` 为真，先核对构建、原图层和取样范围。不要不停重跑相同绑定。即使短片通过，也要看附近像素和其它姿态。

## 4. 逐个表情检查

查看 `motion-audit/review.html` 和 `matrix.json`。检查所有表情的俯仰和三轴正负组合、视线、眨眼、说话、切入切出、头身反向及回中。锁住头与视线后再对比脸部，防止两个预设仅靠转头区分。必要时在 `qa_profile.json` 给特定表情增加必须变化的区域，坐标为锚定层内左、上、右、下的归一化位置。

~~~json
{"expressionRegions":[{"id":"left-lashes","anchorLayerId":"eye_L_lash","uv":[0.05,0.04,0.95,1],"requiredFor":["blink","wink"]}]}
~~~

检查 `sweep-motion/summary.json` 的完整性和实际轨迹来源。缺少相机、构建标识或单位的旧录制只作排查。重复同一段轨迹不会扩大覆盖。

出现 `visible-inversion` 时，在两台相机查看对应三角形和实际可见部分。大头角色尤其要检查发髻垂环和外侧后发。顶点离转轴越远，歪头时的位移越大。新绑定沿发束扩大外侧过渡区，中心颈部继续贴合身体。同一发束切开的段要使用共同的原画坐标。复验时保持原动作范围，检查八个方向的三角形有向面积和连续运动中的自交。

## 5. 把回放、盲审和交付分开

~~~sh
node scripts/l2d.mjs delivery-gate --project ../character --qa ../character/qa/take02 --prepare-review
node scripts/l2d.mjs review-pack --project ../character --qa ../character/qa/take02 --out ../critic-a
~~~

草稿状态 `review-pending` 返回非零。主审看两台相机、原速和 0.25 倍速，填真实观察。逐一回看 `surfaceDecisions` 提示的区间，只有确认设计上有意保留时才记 `intentional`、实际帧和理由。其余先修再验。

按 `qaGate.blindCritics` 为每位独立审阅者另建一个目录。只提供该目录与同一份评判标准，保留各自播放器导出的记录。知道问题位置后的复看记为定向复测。无人完整观看时保留预览状态。播放记录无法证明审阅质量。

~~~sh
node scripts/l2d.mjs delivery-bundle --project ../character --qa ../character/qa/take02 --out ../character/qa/bundle02.json
node scripts/l2d.mjs delivery-gate --project ../character --qa ../character/qa/take02 --critic ../critic-a.json --complete
~~~

多位审阅者重复传入 `--critic`。按[交付检查](./11_studio_delivery.md)分别报告离线产物、回放、实机面捕、用户确认及发布状态。
