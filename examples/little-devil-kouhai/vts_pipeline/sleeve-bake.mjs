// Run once immediately after the preset bake and its initial compilation.
import fs from 'node:fs';
import path from 'node:path';
import {ROOT,WORK,createReference} from './solver_reference.mjs';
import {fitSleeves} from './bake_preset_correctives.mjs';

const file=path.join(WORK,'kouhai_v3.baked.json');
const baked=JSON.parse(fs.readFileSync(file));
if(baked.sleeves)throw Error('Expected a fresh preset bake');
const defaults=Object.fromEntries(baked.parameters.map(p=>[p.id,p.default]));
fitSleeves(baked,createReference(),defaults,
  path.join(ROOT,'export/vts/kouhai_v3/kouhai_v3.moc3'),path.join(WORK,'kouhai_v3.pos.bin'));
baked.sleeves=true;
fs.writeFileSync(file,JSON.stringify(baked));
