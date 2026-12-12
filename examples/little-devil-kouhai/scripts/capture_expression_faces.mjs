// node scripts/capture_laugh_review.mjs MODEL_ROOT NEW_DIRECTORY --all-expressions
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

// A compact 4×4 contact sheet per directed transition keeps all pairs reviewable at 1:1.
export async function captureMouthPairs(page, out, settings, sources, errors, filter) {
  const ids = Object.keys(settings.expressions), pairs = [];
  const available = ids.flatMap(a => ids.filter(b => a !== b).map(b => a + '-to-' + b));
  if (filter?.some(pair => !available.includes(pair))) throw new Error('Unknown directed pair in filter');
  for (const from of ids) {
    for (const to of ids) {
      if (from === to) continue;
      if (filter && !filter.includes(from + '-to-' + to)) continue;
      const bytes = await page.evaluate(([a,b]) => window.laughReview.transition(a,b,16,true), [from,to]);
      const file = from + '-to-' + to + '.jpg';
      await writeFile(path.join(out, file), Buffer.from(bytes,'base64'));
      pairs.push({from, to, file});
    }
  }
  const manifest = { settings, framesPerPair:16, pairs, sources, errors, completed:!errors.length };
  await writeFile(path.join(out,'matrix.json'), JSON.stringify(manifest));
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(out, pairs.length + ' directed transitions');
}

export async function captureAll(page, out, settings, sources, errors) {
  const ids = Object.keys(settings.expressions);
  const views = {
    front: settings.angles,
    left: { ...settings.angles, angleX: -28, angleY: 12, angleZ: -10 },
    right: { ...settings.angles, angleX: 26, angleY: -16, angleZ: 9 },
    natural: {},
  };
  const holds = {}, tracks = {};
  const writeImage = (relative, image) => writeFile(path.join(out, relative), Buffer.from(image, 'base64'));
  const capture = (id, pose) => page.evaluate(([key, p]) => window.laughReview.still(key, p), [id, pose]);
  for (const id of ids) {
    await mkdir(path.join(out, id));
    holds[id] = {};
    for (const [view, pose] of Object.entries(views)) {
      const {data, params} = await capture(id, pose);
      await writeImage(id + '/' + view + '.jpg', data);
      holds[id][view] = params;
    }
    const actual = holds[id].natural;
    const axes = Object.fromEntries(Object.keys(settings.angles).map(k => [k, actual[k]]));
    const neutral = await capture('smug', axes);
    await writeImage(id + '/natural-rest.jpg', neutral.data);
  }
  const pairs = ids.filter(id => id !== 'smug').flatMap(id => [['smug', id], [id, 'smug']]);
  // Exercise mouth handoffs directly, including pairs with open lips at both ends.
  for (const [a,b] of [['vowelA','grin'],['vowelI','vowelUO'],['grin','pout'],
    ['blep','shock'],['puff','blep'],['shock','vowelUO'],['joy','grin'],['lean','joy']]) {
    if (ids.includes(a) && ids.includes(b)) pairs.push([a,b], [b,a]);
  }
  const manifest = {settings, sources, holds, tracks, errors, completed:false};
  const save = () => writeFile(path.join(out, 'capture.json'), JSON.stringify(manifest));
  await save();
  for (const [from, to] of pairs) {
    const key = from + '-to-' + to;
    const frames = await page.evaluate(([a,b]) => window.laughReview.transition(a, b, 16), [from,to]);
    await mkdir(path.join(out, 'transitions', key), {recursive:true});
    const samples = [];
    for (const [i, {data,params}] of frames.entries()) {
      const file = 'transitions/' + key + '/' + String(i).padStart(2,'0') + '.jpg';
      await writeImage(file, data);
      samples.push({file, params});
    }
    tracks[key] = {from, to, samples};
  }
  manifest.completed = !errors.length;
  await save();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(out, ids.length + ' expression buttons, ' + pairs.length + ' real button transitions');
}
