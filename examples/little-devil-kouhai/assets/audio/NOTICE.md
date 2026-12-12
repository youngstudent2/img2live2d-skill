# Web 笑声识别组件

网页在用户开启麦克风后从项目目录加载分类器。音频工作线程只处理本机输入。运行时不需要下载测试语料。

- `audio_bundle.mjs` 和 `wasm/` 来自 [MediaPipe Tasks Audio 0.10.21](https://www.npmjs.com/package/@mediapipe/tasks-audio/v/0.10.21)，Google，Apache-2.0。
- `yamnet.tflite` 来自 Google 的 [YAMNet float32 第 1 版模型文件](https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite)。[模型说明](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)与[项目许可](LICENSE.txt)。
- [本地文件 SHA-256](sha256.json)用于核对两种 WASM 运行时、模块和模型。VTS 原生模型包不含这些组件。

Web 端通过音频分类结果辅助判断笑声。语音内容转写使用独立的离线程序，两条流程互相独立。
