import { readFileSync } from 'node:fs';

const schema = JSON.parse(readFileSync(new URL('./qa_profile.schema.json', import.meta.url), 'utf8'));

// Implements just the vocabulary used in this bundled schema.
function validate(value, spec, path) {
  const fail = message => { throw new Error(`${path}: ${message}`); };
  if (spec.$ref) return validate(value, schema.$defs[spec.$ref.split('/').pop()], path);
  if (spec.oneOf) {
    const errors = [];
    let matches = 0;
    for (const option of spec.oneOf) {
      try { validate(value, option, path); matches++; }
      catch (error) { errors.push(error.message); }
    }
    if (matches !== 1) fail(errors.join(' / '));
    return;
  }
  if ('const' in spec && value !== spec.const) fail(`expected ${spec.const}`);
  if (spec.enum && !spec.enum.includes(value)) fail(`expected one of ${spec.enum}`);
  if (spec.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('expected object');
    for (const key of spec.required) if (!(key in value)) fail(`missing ${key}`);
    for (const [key, child] of Object.entries(value)) {
      if (!Object.hasOwn(spec.properties,key)) fail(`unknown field ${key}`);
      validate(child, spec.properties[key], path + '.' + key);
    }
    if (value.bary && Math.abs(value.bary.reduce((a,b) => a+b,0)-1)>1e-6) fail('bary must sum to one');
  } else if (spec.type === 'array') {
    if (!Array.isArray(value) || value.length<spec.minItems || value.length>spec.maxItems) fail('invalid array length');
    if (spec.uniqueItems && new Set(value).size !== value.length) fail('duplicate item');
    value.forEach((item,i) => validate(item,spec.items,`${path}[${i}]`));
  } else if (spec.type === 'integer' || spec.type === 'number') {
    if (!Number.isFinite(value) || (spec.type==='integer' && !Number.isInteger(value)) ||
        value<spec.minimum || value>spec.maximum || value<=spec.exclusiveMinimum) fail('invalid number');
  } else if (spec.type && (typeof value!==spec.type || value.length<spec.minLength)) fail(`expected ${spec.type}`);
}

export function validateProfile(profile) {
  validate(profile, schema, 'profile');
  const ids = list => {
    const result = new Set(list.map(x => x.id));
    if (result.size !== list.length) throw new Error('Duplicate profile ID');
    return result;
  };
  const cameras = ids(profile.cameras);
  ids([...profile.zones,...profile.joints]);
  ids(profile.ownershipChecks ?? []);
  for (const rule of [...profile.zones,...profile.joints]) {
    if (!cameras.has(rule.cameraId)) throw new Error('Unknown camera: ' + rule.cameraId);
    if (rule.frontLayers?.some(name => rule.backLayers.includes(name))) throw new Error('Overlapping front/back layer sets');
  }
  for (const joint of profile.joints) {
    const pixels=(2*(joint.probeRadiusPx ?? 2)+1)**2;
    if ((joint.minSidePixels ?? 1)>pixels) throw Error(joint.id+': minSidePixels exceeds probe size');
    const used=new Set();
    for (const exemption of joint.allowHidden ?? []) {
      if (!exemption.reason.trim()) throw Error(joint.id+': a hidden side requires a reason');
      for (const frame of exemption.frames) {
        const key=exemption.side+':'+frame;
        if (used.has(key)) throw Error(joint.id+': duplicate hidden exemption '+key);
        used.add(key);
      }
    }
  }
  return profile;
}
