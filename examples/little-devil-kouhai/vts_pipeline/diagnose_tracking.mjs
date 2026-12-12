// Independent diagnostic measurements. These never change the package or the main 470-pose gate.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const src = fileURLToPath(new URL('./', import.meta.url));
const work = path.join(src, 'work');
execFileSync(process.execPath, [path.join(src, 'moc3_parity_gate.mjs'), '--tracking-diagnostics'], {
  stdio: ['ignore','ignore','inherit'],
});
const raw = JSON.parse(fs.readFileSync(path.join(work, 'kouhai_v3.tracking_report.json')));
const poses = raw.poses;
if (poses.length !== 321 || raw.failures.length) throw Error('Incomplete tracking diagnostics');

const round = n => +n.toFixed(5);
const groups = {};
for (const prefix of ['Torso ', 'Paired 0.25 ', 'Paired 0.5 ', 'Paired 0.75 ']) {
  const rows = poses.filter(p=>p.name.startsWith(prefix));
  const worst = rows.reduce((a,b)=>a.metrics.visible.max>b.metrics.visible.max ? a : b);
  const maxima = {};
  for (const region of ['visible','face','armTorso','wrists','sideLocks']) {
    maxima[region] = round(Math.max(...rows.map(row=>row.metrics[region].max)));
  }
  groups[prefix.trim()] = {
    samples:rows.length,
    maxVertexErrorPx:maxima,
    maxVisibleP95Px:round(Math.max(...rows.map(row=>row.metrics.visible.p95))),
    peakPose:worst.name, peakMesh:worst.worstVisible[0].id,
    peakInputs:Object.fromEntries(Object.entries(worst.inputs).map(([k,v])=>[k,round(v)])),
  };
}
const bodyYaw10 = poses.filter(row=>row.name==='Torso 10' || row.name==='Torso -10');
if (bodyYaw10.length!==2) throw Error('Missing 10-degree torso probes');
const checks = {
  bodyYaw10: {limitPx:1.5, errorsPx:Object.fromEntries(bodyYaw10.map(p=>[p.name,round(p.metrics.visible.max)]))},
  torsoSweep: {limitPx:5, maxErrorPx:groups.Torso.maxVertexErrorPx.visible},
};
const failed = bodyYaw10.some(p=>p.metrics.visible.max>checks.bodyYaw10.limitPx) ||
  poses.some(p=>p.name.startsWith('Torso ') && p.metrics.visible.max>checks.torsoSweep.limitPx);
const summary = {
  checks, failed,
  modelSha256:raw.modelSha256, samples:poses.length,
  interpretation:'Diagnostic vertex distances on the 2304 x 3456 canvas. Only the isolated torso samples have limits. No VTS app test.',
  torso:'Body yaw only, -28 to +28 degrees every 0.25 degrees.',
  paired:'32 samples per gain with face-profile angular targets in sync. No smoothing, eye/mouth or physics input.',
  groups,
};
const out = path.join(work, 'tracking-diagnostics.json');
fs.writeFileSync(out, JSON.stringify(summary,null,2)+'\n');
console.log(out);
if (failed) throw Error('Body yaw registration exceeds tolerance: '+JSON.stringify(checks));
console.log('Torso sweep passed, 225 probes. Paired tracking diagnostics recorded, 96 probes.');
