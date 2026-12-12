# Little Devil Kouhai · 小恶魔学妹

## Artwork and production

The original illustration was generated with **gpt-image-2**. The project owner supplied the 2304 × 3456 master and confirmed permission to distribute this example. **Antigravity** created the original img2live2d skill and the original model. **Codex** contributed inspection tools, rig and texture adjustments, and motion regression tests. See the [artwork and model terms](LICENSE-ARTWORK.md) before using the character.

The PSD and exported layers preserve the drawing stage. The v1.4.1 Web and native packages include additional changes to the packed textures, expression controls and moving contacts. The [Web binding report](qa/binding.json) covers hair and tail motion, sleeve and elbow deformation, and collar and waist attachments. The native package inventory in `vts/verification.json` lists the four runtime variants and the limits of offline testing.

The 43 production inputs include separated parts, completed surfaces, expression references and alternate views. Of the 38 PNG files, 32 carry Google content-credential markers and six carry OpenAI markers. The six cover the two hands, the cheeks and three mouth expressions. The remaining five inputs are JPEGs without equivalent embedded markers. [Source inventory](source-credits.json) lists the input keys, dimensions and SHA-256 hashes. These markers describe provenance only. Their digital signatures have not been independently validated.

Alongside those 43 inputs, the newer [hand artwork](assets/hand_cel_source.png) carries an OpenAI marker. Its digest is listed separately as `handPaint`.

The two [OpenAI Image expression boards](qa/guides/) are visual targets from the original production review. They cover 14 poses. These are separate from the 43 production inputs and from the rendered Studio and native samples. The additional grin and pout poses use [individual references](assets/plates/expressions/).

## Software and services

| Component | Use in this example |
| --- | --- |
| Project WebGL2 renderer | Draws the layered Web model with its own rig and shaders. Manual controls and pointer tracking work without camera or microphone access. |
| [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js) | After the user enables camera tracking and grants permission, the browser runs face tracking locally. The example bundles MediaPipe Tasks Vision 0.10.18, WebAssembly and the face model in [assets/vision](assets/vision/). |
| [MediaPipe Tasks Audio and YAMNet](assets/audio/NOTICE.md) | Web Audio drives microphone lip sync. MediaPipe Tasks Audio 0.10.21 and the YAMNet classifier provide local laughter detection. The browser loads these files from [assets/audio](assets/audio/). Native VTS packages use their own tracking profiles. |
| [PurismCore](https://github.com/SakuraMotion/PurismCore) | Sakura Motion Project's [MIT-licensed implementation](https://github.com/SakuraMotion/PurismCore/blob/master/LICENSE) was used for offline native model checks. A compatibility check is distinct from a live VTube Studio session. |
| [Live2D Cubism](https://docs.live2d.com/en/cubism-editor-manual/file-type-and-extension/) and [VTube Studio](https://github.com/DenchiSoft/VTubeStudio) | The native package contains runtime model data, textures and configuration. The Cubism Editor, official Cubism Core binary, VTube Studio application and editable `.cmo3` project are not included. |

Rebuilding assets uses Python packages including Pillow, NumPy, SciPy and OpenCV. Browser tests and video reports use additional tools such as Playwright and FFmpeg. These dependencies retain their own licenses.
