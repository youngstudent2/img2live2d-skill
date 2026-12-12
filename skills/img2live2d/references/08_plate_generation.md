# Nano Banana 3 拆件与补画 / Plate generation

新立绘需要通过 Antigravity 或图像编辑 API 调用 Nano Banana 3。技能不提供模型权限、密钥或额度。默认命令只准备本地任务。示例模型已经包含素材，无需重新生成。

Run the commands below from the skill directory. Replace `character` with the project directory. Install the Python dependencies in `requirements.txt`. Use the [region and style guide](01_nb3_decomposition_and_inpaint.md) to write a separate prompt for each surface. Replace the sample task in `plates.json` before generating new artwork.

## Antigravity 交接 / Local handoff

```json
{
  "master": "assets/master.png",
  "route": "antigravity",
  "tasks": [
    {
      "id": "neck",
      "prompt": "Remove the choker and reconstruct only the neck underneath it. Preserve the crop, scale, collar, skin tone, original shading and line weight."
    }
  ]
}
```

- `master` and optional task `mask` are project-relative paths. IDs must be unique, using letters, digits, underscores or hyphens.
- Optional `"roi": [120, 80, 760, 720]` means left, top, right and bottom coordinates in master pixels. Right and bottom are excluded. Omit the ROI to use the entire master.
- The optional grayscale review mask can match the master or the crop. White means editable. Black means compare against the original. It is a local evaluation aid. Only the prompt and cropped image go to the API.

```sh
node scripts/l2d.mjs check-access --project character
node scripts/l2d.mjs generate --project character
```

在 `plate_jobs/status.json` 查看每个任务的 `job` 路径。打开其中的 `request.json` 和 `input.png`，由你或助手在 Antigravity 里执行图片编辑。把返回的图片放回同目录，命名为 `result.png`。保持原尺寸和位置。脚本不会自动操作 Antigravity。

Open the job directory reported under `tasks[].job`. Use Antigravity to edit `input.png` with the prompt from `request.json` and save `result.png` in that same directory. Import the result and compare it with the input.

```sh
node scripts/l2d.mjs resume --project character
node scripts/l2d.mjs validate-plate --project character --id neck
node scripts/l2d.mjs validate-plate --project character --id neck --accept
```

`--accept` requires an existing `review_required` result whose bytes have stayed unchanged since the last check. Inspect framing, linework, color and the actual revealed area before accepting. A changed image needs another review. To reject and reopen one task, use the following commands.

```sh
node scripts/l2d.mjs validate-plate --project character --id neck --reject
node scripts/l2d.mjs retry --project character --id neck
```

## API 接入 / Gemini generateContent

Replace `route` with `"api"` and add the following `api` object to the same `plates.json`. Keep the original master and tasks.

```json
{
  "route": "api",
  "api": {
    "endpoint": "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
    "model": "gemini-nano-banana-3",
    "keyEnv": "NB3_API_KEY"
  }
}
```

Use a trusted [Nano Banana 3 endpoint](https://aistudio.google.com/docs/models/gemini-nano-banana-3). Compatible services must implement Gemini `generateContent`, `x-goog-api-key` and inline images. Configure `NB3_API_KEY` or `GEMINI_API_KEY` in the process environment only. Keep keys out of commands, prompts, JSON, URLs and version control. Review the configured host before using `--probe` or `--execute`. HTTPS is required except for loopback tests. Redirects are refused.

```sh
node scripts/l2d.mjs check-access --project character
node scripts/l2d.mjs generate --project character
```

这两条命令不会联网。第一条只检查配置和密钥是否存在。第二条列出将要发出的任务。只有明确需要查模型信息时，才运行下一条命令。

```sh
node scripts/l2d.mjs check-access --project character --probe
```

The optional [model metadata check](https://ai.google.dev/api/models) sends one authenticated GET, without artwork or prompts. It checks the returned model name and `supportedGenerationMethods`. Model visibility does not guarantee permission to edit images or available quota. The handoff route supports local checks only.

**以下命令会向已配置的服务发送立绘裁切图和提示词，可能产生费用。** The following command authorizes an image edit for this task.

```sh
node scripts/l2d.mjs generate --project character --id neck --execute
```

API output uses the same review steps as Antigravity. Without `--id`, execution includes every eligible task. Without `--execute`, API generation, retry and resume are dry runs. `validate-plate` always stays local.

## 恢复与检查 / Recovery and inspection

- `generate` and `resume` prepare pending jobs and collect returned images. A project lock prevents overlapping runs. Inspect `plate_jobs/status.json` after a run.
- `retry` processes failed jobs. A stopped request without a saved result has uncertain billing. Verify the provider's history first. A broad retry skips this job. Only `retry --id neck --execute` can explicitly resubmit it. If the image exists, `resume --execute` can collect it while also sending any remaining pending jobs. Use `validate-plate --id neck` for local recovery only.
- Correct missing credentials before generating. Check service access for `authentication` and `permission`, the exact model URL for `model_or_endpoint`, and pacing or balance for `rate_or_quota`. Review provider restrictions for `blocked`. Inspect the response format for `no_image` or `invalid_response`. There are no automatic paid retries.
- Corrupt images, wrong dimensions and empty alpha fail validation. Re-export at the requested crop size, replace `result.png` and run `validate-plate --id neck` locally to review it without generating again. Alternatively, retry that task. Rejected outputs stay in the job directory for diagnosis.
- `checks.flags` highlights changes in alignment, tone, detail density and missing pixels. Shift estimates use phase correlation on a reduced image. Similarity and alpha checks are most useful with a protected region. A missing reference or low texture can make alignment unmeasurable. These heuristics cannot prove that the drawing style matches. Even a result with no flags needs visual review.
- Accepted assets live under `assets/plates/`. The manifest maps each accepted ID to a project-relative PNG. Existing unrelated `assets/manifest.json` files are preserved by using `assets/plate_manifest.json`. Changing a crop, prompt, review mask, route, endpoint or model changes the job fingerprint. Re-run the command after any input change. Unchanged accepted files are reused after a hash check. No files are automatically added to the layer stack.
- Exit 0 means the requested operation completed. Check `tasks[].status` before using any output. Pending handoffs and results awaiting review are not accepted assets. Exit 1 means a job or required check needs attention. Exit 2 indicates invalid configuration or another running operation.

Run `python -B tests/test_plates.py` from a full checkout to exercise local handoff, cache invalidation, mock API replies, permission failures, interruption recovery and duplicate request prevention. Tests use synthetic images and a loopback server only.
