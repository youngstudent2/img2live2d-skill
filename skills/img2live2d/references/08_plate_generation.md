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
- Optional `"roi": [120, 80, 760, 720]` means left, top, right and bottom coordinates in master pixels. Right and bottom are excluded. Omit the ROI to use the entire master. When square output is likely, expand the crop to a square around the interface where possible. Keep two stable landmarks on opposite sides of the edit.
- The optional grayscale review mask can match the master or the crop. White means editable. Black means compare against the original. It is a local evaluation aid. Only the prompt and cropped image go to the API.

```sh
node scripts/l2d.mjs check-access --project character
node scripts/l2d.mjs generate --project character
```

立绘可以由任何工具生成。后续拆件、遮挡补画及表情参考统一交给 Antigravity 内置 `image-generator`，或走下方 Nano Banana 3 API。不可用时保留待办并停止，禁止改调 OpenAI Image、其他本机生图程序或代写替代脚本。不要用文件复制或手写回执绕过校验。

1. Check `rig_spec.json` for the planned surfaces and maximum. Read `plate_jobs/status.json` → `tasks[].job` → `request.json`. The local handoff creates crops and requests only. Confirm `image-generator` is listed in the current Antigravity session. Stop if unavailable.
2. Delegate an edit with `invoke_subagent` and `TypeName="image-generator"`. Include the request prompt and the **absolute job input.png path** in the brief. Tell the agent to pass that exact path in `generate_image.ImagePaths`, keep scale and framing, attempt once, and return the original saved artifact path. Use one job per delegation. Check the first receipt before proceeding, with at most two in flight by default. Include pending work and retries in the limit. On a quota error stop submitting, finish local checks on returned images and report the reset time if available. Never silently reduce the tier.
3. On the same machine, import the original conversation artifact. Replace ARTIFACT_PATH with the returned path. The importer matches the local parent and child records, image tool input and saved output in the Antigravity desktop or CLI conversation directory. It stores file hashes and identifiers, never the transcript. Local evidence guards against accidental substitutions. It cannot prove the exact underlying model or billing.

```sh
node scripts/l2d.mjs import-plate --project character --id neck --artifact "ARTIFACT_PATH"
node scripts/l2d.mjs validate-plate --project character --id neck
node scripts/l2d.mjs validate-plate --project character --id neck --accept
```

If only the pixel dimensions changed, inspect the framing first and re-import the same artifact with `--fit` to resize to the requested ROI. Check the same landmarks before accepting, especially chin, ear roots and collar. If they still shift, record the correction transform and verify the aligned layer before rigging. Matching dimensions alone cannot establish alignment. For missing records, wait for the subagent to finish writing its log and retry the local import. A bare or replaced `result.png` fails with `unverified_source`. Do alignment and masking downstream on copies of accepted plates.

`--accept` requires a `review_required` result with an unchanged hash and recorded origin. Inspect framing, linework, color and the actual revealed area before accepting. To reject and reopen one task, use the following commands.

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

- `generate` and `resume` prepare pending jobs and recheck results. A project lock prevents overlapping runs. In `plate_jobs/status.json`, `recordedCalls` counts API submissions and observed native tool calls, including failures and retries for matching inputs. `remainingPlannedCalls` is the remaining project allowance. It does not measure provider quota or charges. `attempts` counts local preparations. The original `rig_spec.json` is a plan.
- Before resuming generation, run `node scripts/l2d.mjs resume --project character --conversation PARENT_UUID` on the Antigravity machine. This is local for the handoff route. A prior import identifies the parent automatically. Supply its ID explicitly if no image was imported. Compare the count with actual usage if logs are missing or requests are in flight. Keep accepted jobs, skip unchanged crops and report the missing IDs. Never spend extra calls to compensate for failures.
- `retry` processes failed jobs. A stopped request without a saved result has uncertain billing. Verify the provider's history first. A broad retry skips this job. Only `retry --id neck --execute` can explicitly resubmit it. If the image exists, `resume --execute` can collect it while also sending any remaining pending jobs. Use `validate-plate --id neck` for local recovery only.
- Correct missing credentials before generating. Check service access for `authentication` and `permission`, the exact model URL for `model_or_endpoint`, and pacing or balance for `rate_or_quota`. Review provider restrictions for `blocked`. Inspect the response format for `no_image` or `invalid_response`. There are no automatic paid retries.
- Corrupt images, wrong dimensions and empty alpha fail validation. Check the original output before any new attempt. Rejected outputs stay in the job directory for diagnosis.
- `checks.flags` highlights changes in alignment, tone, detail density and missing pixels. Shift estimates use phase correlation on a reduced image. Similarity and alpha checks are most useful with a protected region. A missing reference or low texture can make alignment unmeasurable. These heuristics cannot prove that the drawing style matches. Even a result with no flags needs visual review.
- Accepted assets live under `assets/plates/`. The manifest maps each accepted ID to a project-relative PNG. Existing unrelated `assets/manifest.json` files are preserved by using `assets/plate_manifest.json`. Changing a crop, prompt, review mask, route, endpoint or model changes the job fingerprint. Re-run the command after any input change. Unchanged accepted files are reused after a hash check. No files are automatically added to the layer stack.
- Exit 0 means the requested operation completed. Check `tasks[].status` before using any output. Pending handoffs and results awaiting review are not accepted assets. Exit 1 means a job or required check needs attention. Exit 2 indicates invalid configuration or another running operation.

Run `python -B tests/test_plates.py` from a full checkout to exercise local handoff, cache invalidation, mock API replies, permission failures, interruption recovery and duplicate request prevention. Tests use synthetic images and a loopback server only.
