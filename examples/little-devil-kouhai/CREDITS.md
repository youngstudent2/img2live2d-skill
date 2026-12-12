# Little Devil Kouhai · 小恶魔学妹

## Artwork and production

The project owner supplied the 2304 × 3456 illustration and confirmed permission to distribute the example. The grouped PSD, WebGL artwork and VTube Studio textures share this master. Refer to the [artwork and model terms](LICENSE-ARTWORK.md) before using the character.

Antigravity created the original img2live2d skill and led the original model production. Codex contributed portable inspection tools, motion regression tests and subsequent rig refinements. The [Web binding update](qa/binding.json) by Codex covers chain deformation for the hair and tail, sleeve and elbow motion, and attachment points at the collar and waist. These production credits are separate from authorship of the source illustration.

The 43 production inputs include separated parts, completed surfaces, expression references and alternate views. Of the 38 PNG files, 32 carry Google content-credential markers and six carry OpenAI markers. The six cover the two hands, the cheeks and three mouth expressions. The remaining five inputs are JPEGs without equivalent embedded markers. [Source inventory](source-credits.json) lists the input keys, dimensions and SHA-256 hashes. These markers describe provenance only. Their digital signatures have not been independently validated.

Alongside those 43 inputs, the newer [hand artwork](assets/hand_cel_source.png) carries an OpenAI marker. Its digest is listed separately as `handPaint`.

The two [OpenAI Image expression boards](qa/guides/) are visual targets from the original production review. They cover 14 poses. These are separate from the 43 production inputs and from the rendered Studio and native samples. The additional grin and pout poses use [individual references](assets/plates/expressions/).

## Software and services

| Component | Use in this example |
| --- | --- |
| Project WebGL2 renderer | Draws the layered Web model with its own rig and shaders. Manual controls and pointer tracking work without camera or microphone access. |
| [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js) | When camera tracking is enabled, the browser requests camera permission and fetches `@mediapipe/tasks-vision` 0.10.18 and its WebAssembly files from jsDelivr, plus a face model from Google Storage. Face inference runs in the browser. Microphone lip sync uses the browser's Web Audio API separately. |
| [PurismCore](https://github.com/SakuraMotion/PurismCore) | Sakura Motion Project's [MIT-licensed implementation](https://github.com/SakuraMotion/PurismCore/blob/master/LICENSE) was used for offline native model checks. A compatibility check is distinct from a live VTube Studio session. |
| [Live2D Cubism](https://docs.live2d.com/en/cubism-editor-manual/file-type-and-extension/) and [VTube Studio](https://github.com/DenchiSoft/VTubeStudio) | The native package contains runtime model data, textures and configuration. The Cubism Editor, official Cubism Core binary, VTube Studio application and editable `.cmo3` project are not included. |

Rebuilding assets uses Python packages including Pillow, NumPy, SciPy and OpenCV. Browser tests and video reports use additional tools such as Playwright and FFmpeg. These dependencies retain their own licenses.
