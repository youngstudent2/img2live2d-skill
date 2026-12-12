# Studio 本地面捕资源

Studio 在启动面捕时从本机加载这一目录中的模型和运行时。版本与原先外链所指定的相同。无需在运行时向 CDN 或 Google Storage 请求脚本、模型和 WASM。

## 来源及完整性

- [MediaPipe Tasks Vision 0.10.18](https://registry.npmjs.org/@mediapipe/tasks-vision/0.10.18) 的作者为 MediaPipe，包内记录的许可为 Apache-2.0。保留了[该版本上游许可证及第三方声明](https://github.com/google-ai-edge/mediapipe/blob/v0.10.18/LICENSE)的[本地副本](LICENSE)。
- 来自 [npm 发布包](https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.18.tgz) 的 ES 模块、SIMD 与非 SIMD 的两套 WASM 和加载脚本均未修改。源码映射文件按模块尾部所引用的文件名存放。安装时按 npm 给出的 SRI 核对整包，并核对过 ES 模块与原 jsDelivr 地址返回的字节一致。

```
sha512-NRIlyqhGUz1Jdgcs6YybwPRhLK6dgeGAqAMXepIczEQ7FmA/0ouFtgMO1g9SPf/HaDSO8pNVdP54dAb9s9wj/Q==
```

- [Google MediaPipe Face Landmarker](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) 为原项目使用的 float16 第 1 版，文件未经修改。下载时核对了 Google Storage 返回的 3,758,596 字节长度及内容摘要。模型信息见 [Google AI Edge 模型说明](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker#models)。
- [sha256.json](sha256.json) 固定上述依赖的实际字节摘要。使用其他版本时应核实上游来源和许可，并一起复测 JS、WASM、模型和表情系数。

## 验证

在项目根目录执行以下命令。默认只用空白画布推理，校验文件、加载及无脸结果。在本地已有可用于测试的正面闭嘴单人样本时，可按第二行传入路径验证真实检测、丢脸回正、复现后重新跟踪。所有测试均在独立无头 Chromium 里进行，阻止外部请求，无需打开物理摄像头或麦克风。

```powershell
node scripts/test_local_vision.mjs
node scripts/test_local_vision.mjs --tracker --image $samplePath --server http://127.0.0.1:4174
```

省略 `--server` 会直接从磁盘读取运行时，在隔离页面中模拟同源加载。使用本机服务时会核对它返回的文件，WASM 建议返回 `application/wasm`，避免浏览器重复下载。独立验证运行时可用 `--gpu` 或 `--nosimd`，此时省略 `--tracker`。
