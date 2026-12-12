import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.PYTHON || 'python';
const work = 'vts_pipeline/work/kouhai_v3';
function inputs() {
  const rig = 'assets/rig_v3.json';
  const atlases = JSON.parse(fs.readFileSync(path.join(root, rig))).atlases;
  const files = [rig, ...atlases, 'assets/master_4k.png', 'LICENSE-ARTWORK.md', 'vts_pipeline/mouse-profile.json', 'src/engine/rig-solver.js', 'src/engine/webgl-artmesh.js',
    'src/engine/physics.js', 'src/engine/garment-volume.js', 'src/engine/deformer-3d.js',
    'src/engine/hair.mjs', 'src/engine/hair_data.mjs', 'src/engine/tail.mjs',
    'src/engine/tail_weights.mjs', 'src/engine/seams.mjs',
    'src/ui/studio.js', 'vts_pipeline/vts_bundle_exporter.py',
    'vts_pipeline/bake_preset_correctives.mjs', 'vts_pipeline/sleeve-bake.mjs'];
  return Object.fromEntries(files.map(file => [file, createHash('sha256')
    .update(fs.readFileSync(path.join(root, file))).digest('hex')]));
}
const sourceHashes = inputs();
const stages = [
  [python, 'vts_pipeline/purism/build.py'],
  [python, 'vts_pipeline/vts_asset_prep.py'],
  [process.execPath, 'vts_pipeline/moc3_baker.mjs'],
  [python, 'vts_pipeline/compile_moc3_from_baked.py', work + '.baked.json',
    work + '.pos.bin', 'export/vts/kouhai_v3/kouhai_v3.moc3'],
  [process.execPath, 'vts_pipeline/sleeve-bake.mjs'],
  [python, 'vts_pipeline/compile_moc3_from_baked.py', work + '.baked.json',
    work + '.pos.bin', 'export/vts/kouhai_v3/kouhai_v3.moc3'],
  [python, 'vts_pipeline/vts_bundle_exporter.py'],
  [process.execPath, 'vts_pipeline/moc3_parity_gate.mjs'],
  [process.execPath, 'vts_pipeline/diagnose_tracking.mjs'],
  [process.execPath, 'vts_pipeline/diagnose_hair.mjs'],
  [python, 'vts_pipeline/pack_vts_share.py'],
];
for (const [executable, ...args] of stages) {
  console.log(`[build] ${args.join(' ')}`);
  const result = spawnSync(executable, args, {
    cwd: root, stdio: 'inherit', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (JSON.stringify(inputs()) !== JSON.stringify(sourceHashes)) {
  throw Error('Studio inputs changed during compilation. Rebuild against the new revision before verification.');
}
fs.writeFileSync(path.join(root, work + '.build-inputs.json'), JSON.stringify(sourceHashes, null, 2));
