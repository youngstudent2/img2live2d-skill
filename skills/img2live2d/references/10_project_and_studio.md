# 新角色工程 / Character project and Web Studio

Run these commands in the installed `img2live2d` directory. Node.js 22+ and the packages in `requirements.txt` are needed. Each `init` call expects a new or empty output directory. The source illustration may live anywhere. Keep the working files in a separate folder from the installed skill.

## 不用额度，先跑一次 / Offline walkthrough

```sh
node scripts/l2d.mjs init --project ../practice --fixture
node scripts/l2d.mjs psd --project ../practice
node scripts/l2d.mjs validate-psd --project ../practice --file ../practice/export/model.psd
node scripts/l2d.mjs build-web --project ../practice
python -m http.server 0 --bind 127.0.0.1 --directory ../practice/web
```

打开终端打印的本机地址。拖动画面或调整滑杆，试试表情、网格、图层与录制。按 Ctrl+C 停止服务。练习模型由十个几何图层组成，专门用于测试遮挡和接缝。

Open the printed loopback address in a WebGL2 browser. Start recording, drag or change a preset, then stop and export the trajectory. Move the downloaded file to `../practice/take.json` and run the following from the skill directory.

```sh
node scripts/l2d.mjs record --rig ../practice/web/rig.json --profile ../practice/qa_profile.json --trajectory ../practice/take.json --out ../practice/qa/take
node scripts/l2d.mjs replay --recording ../practice/qa/take --out ../practice/qa/replay
```

See [motion recording and review](07_motion_recording.md). The supplied practice track `trajectory.json` also works without interactive recording.

## 从立绘开工 / Start with your own files

Choose **one** command. With an image alone, the project starts with a single reference layer and a sample plate request. Update `plates.json` to match the actual occlusions and review [image editing and recovery](08_plate_generation.md) before using it. The API option writes the provider configuration only.

```sh
node scripts/l2d.mjs init --project ../character --image ../portrait.png --tier T5
node scripts/l2d.mjs init --project ../character --image ../portrait.png --tier T5 --route api
node scripts/l2d.mjs init --project ../character --image ../portrait.png --layers-dir ../aligned --tier T3
```

`--layers-dir` imports full-canvas PNGs from a single directory, sorted by filename from back to front. Use a numeric prefix such as `010_body.png` and `020_head.png`. Keep the master outside that directory. Imported copies use RGBA. For cropped cutouts, specify the RGBA files and top-left offsets in `layers.json`. Use the original master coordinate system throughout.

`--expressions neutral,wink,laugh` seeds those names in both the plan and the Studio manifest. Names without authored controls appear in `unboundPresets`. Set their control values in `layers.json` and rebuild. When specifying only a count, author the actual presets separately.

| File | What to edit |
| --- | --- |
| `rig_spec.json` | Planned tier, deliverables, angle ranges and required checks |
| `assets/master.png` | Original reference normalized to RGBA |
| `plates.json` | Real part IDs, regions, masks and prompts before editing |
| `layers.json` | Stack, folders, paths, transforms, visibility, presets and motion drives |
| `qa_profile.json` | Anchor both cameras on real features and add coverage zones or joints before a sweep |

Each accepted image appears in the plate manifest. Extract the approved surface with its alpha mask before using it as a layer. A clean plate can contain other surfaces. For a ready-to-use transparent crop, set `file` to its accepted project-relative path, `x` and `y` to the crop origin. Replace or remove the reference layer to prevent it from hiding holes. Keep the mastered source separately. A missing binding leaves that layer static.

## 绑定和预览 / Bind and preview

Use the [layer manifest format](09_psd.md) for PSD and Web. A layer entry might look like this. Set the pivot to an actual attachment point in master pixels.

```json
{
  "id": "front_lock",
  "name": "鬓发",
  "group": "前发",
  "file": "layers/front_lock.png",
  "x": 412, "y": 200,
  "drive": {"pivot": [468, 218], "angleX": [12, 1], "angleY": [0, 6], "angleZ": 9}
}
```

- A head slider goes from −1 to +1. `drive.angleX` and `drive.angleY` are full-travel [horizontal, vertical] displacements in pixels. `drive.angleZ` is the maximum rotation in degrees. The pivot defaults to the center of the opaque bounding box.
- Set `"blink": true` or `"mouth": true` **inside drive** only for the relevant parts. These controls scale the vertical extent around the pivot. Define the desired states in the top-level `presets` map using `angleX`, `angleY`, `angleZ`, `blink` and `mouth`. Blink and mouth values run from 0 to 1. The starter poses are examples. Check neutral, eye closure and jaw shape manually.
- Run `psd` and `build-web` again after editing the manifest. Serve only the generated `web` directory. `web/rig.json` can be passed to `l2d inspect` or `sweep`. Keep custom code outside the generated folder. If its files have been edited, preserve the folder under another name before rebuilding.

Web Studio packs normal, unclipped RGBA layers into atlases. Its starting geometry has two triangles per cropped layer. Use a dedicated character solver for advanced deformations, masks, springs and VTS export. The project template creates no `.moc3` or editable Cubism project. Do not claim a completed moving model from the reference layer or the three sample poses.
