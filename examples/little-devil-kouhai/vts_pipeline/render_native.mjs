// Render local native MOC3 geometry, textures and masks using PurismCore and WebGL2.
// Usage after build: node vts_pipeline/render_native.mjs [overview|expressions|locks|wrists]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { evalCore } from './native_core.mjs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2] ?? 'overview';
// Native canvas crops: center x/y, width/height in pixels, rendered tile width.
const crops = {
  overview: [1152,1728,2304,3456,336],
  expressions: [1152,1040,910,790,348],
  locks: [1152,1110,1350,1060,380],
  wrists: [1152,960,1960,840,440],
};
if (!Object.hasOwn(crops,mode)) throw Error('Unknown view: '+mode);
const modelDir = path.join(ROOT, 'export/vts/kouhai_v3');
const outDir = path.join(ROOT, 'vts_pipeline/work/render',mode);
const masterPath = mode === 'overview' ? path.join(ROOT, 'assets/master_4k.png') : null;
if (masterPath && !fs.existsSync(masterPath)) throw new Error('Requested master image missing: ' + masterPath);
fs.mkdirSync(outDir, { recursive: true });

// Locate .model3.json automatically
const model3File = fs.readdirSync(modelDir).find((f) => f.endsWith('.model3.json'));
if (!model3File) throw new Error(`No .model3.json found in ${modelDir}`);
const modelName = model3File.replace(/\.model3\.json$/, '');
const workDir = path.join(outDir, 'work');
fs.mkdirSync(workDir, { recursive: true });
const model3 = JSON.parse(fs.readFileSync(path.join(modelDir, model3File), 'utf8'));
const mocPath = path.join(modelDir, model3.FileReferences.Moc);

// ------------------------------------------------------------------
// LAYER 1: PurismCore ABI v5 Verify + Info + JSON Cross-Reference
// ------------------------------------------------------------------
const verifyOut = evalCore('verify', mocPath);
const verifyJson = JSON.parse(verifyOut);
if (!verifyJson.valid || verifyJson.nanVerts !== 0) {
  throw new Error(`Layer 1 verify FAILED: ${verifyOut}`);
}

const infoOut = evalCore('info', mocPath);
const infoJson = JSON.parse(infoOut);

const paramSet = new Set(infoJson.parameters.map((p) => p.id));
const partSet = new Set(infoJson.parts.map((p) => p.id));
const drawableSet = new Set(infoJson.drawables.map(d => d.id));
const crossErrors = [];
const full = modelName === 'kouhai_v3';
if (verifyJson.mocVersion !== 5) crossErrors.push('Expected moc version 5');
if (full && (paramSet.size !== 48 || partSet.size !== 13 || drawableSet.size !== 265)) {
  crossErrors.push('Expected 265 drawables, 48 distinct parameters and 13 distinct parts');
}
for (const h of model3.HitAreas ?? []) if (!drawableSet.has(h.Id)) crossErrors.push('Unknown HitArea drawable ' + h.Id);

// Verify Textures exist
const texRelList = model3.FileReferences.Textures || [];
for (const trel of texRelList) {
  const tp = path.join(modelDir, trel);
  if (!fs.existsSync(tp)) crossErrors.push(`Missing texture: ${trel}`);
}
for (const d of infoJson.drawables) {
  if (d.tex < 0 || d.tex >= texRelList.length) crossErrors.push(`Drawable ${d.id} textureNo ${d.tex} OOB`);
  for (const m of d.masks) {
    if (!Number.isInteger(m) || m < 0 || m >= infoJson.drawables.length) crossErrors.push('Invalid mask index on ' + d.id);
  }
}

// Verify Groups
for (const g of model3.Groups || []) {
  for (const pid of g.Ids || []) {
    if (!paramSet.has(pid)) crossErrors.push(`model3 Group ${g.Name} unknown param ${pid}`);
  }
}

// Verify Physics3
if (model3.FileReferences.Physics) {
  const pp = path.join(modelDir, model3.FileReferences.Physics);
  if (!fs.existsSync(pp)) {
    crossErrors.push(`Missing physics3: ${model3.FileReferences.Physics}`);
  } else {
    const phys3 = JSON.parse(fs.readFileSync(pp, 'utf8'));
    const expectedPhys = infoJson.parameters.filter(p => p.id.startsWith('ParamPhys')).map(p => p.id);
    const outputs = (phys3.PhysicsSettings || []).flatMap(s => (s.Output || []).map(o => o.Destination.Id));
    if (full && (phys3.Meta.Fps !== 60 || phys3.PhysicsSettings.length !== 18 ||
        outputs.length !== 18 || expectedPhys.some(id => !outputs.includes(id)))) crossErrors.push('Expected 18 unique Phys outputs and 18 chains at 60 FPS');
    for (const s of phys3.PhysicsSettings || []) {
      for (const inp of s.Input || []) {
        if (inp.Source?.Target === 'Parameter' && !paramSet.has(inp.Source.Id)) {
          crossErrors.push(`physics3 ${s.Id} input unknown param ${inp.Source.Id}`);
        }
      }
      for (const outp of s.Output || []) {
        if (!(outp.VertexIndex > 0 && outp.VertexIndex < s.Vertices.length)) crossErrors.push('Invalid physics vertex: ' + s.Id);
        if (outp.Destination?.Target === 'Parameter' && !paramSet.has(outp.Destination.Id)) {
          crossErrors.push(`physics3 ${s.Id} output unknown param ${outp.Destination.Id}`);
        }
      }
    }
  }
}

// Verify DisplayInfo (cdi3)
if (model3.FileReferences.DisplayInfo) {
  const cp = path.join(modelDir, model3.FileReferences.DisplayInfo);
  if (!fs.existsSync(cp)) {
    crossErrors.push(`Missing cdi3: ${model3.FileReferences.DisplayInfo}`);
  } else {
    const cdi = JSON.parse(fs.readFileSync(cp, 'utf8'));
    const groups = new Set((cdi.ParameterGroups || []).map(g => g.Id));
    if (full && (new Set(cdi.Parameters.map(p => p.Id)).size !== paramSet.size ||
        new Set(cdi.Parts.map(p => p.Id)).size !== partSet.size)) crossErrors.push('Incomplete cdi3 parameter or part coverage');
    for (const p of cdi.Parameters || []) {
      if (p.GroupId && !groups.has(p.GroupId)) crossErrors.push('cdi3 unknown group ' + p.GroupId);
      if (!paramSet.has(p.Id)) crossErrors.push(`cdi3 unknown param ${p.Id}`);
    }
    for (const pt of cdi.Parts || []) {
      if (!partSet.has(pt.Id)) crossErrors.push(`cdi3 unknown part ${pt.Id}`);
    }
  }
}

// Verify Expressions
const expressions = model3.FileReferences.Expressions || [];
if (full && (new Set(expressions.map(e => e.File)).size !== 18 || new Set(expressions.map(e => e.Name)).size !== 18)) crossErrors.push('Expected 16 expressions and 2 accessory switches');
for (const exp of model3.FileReferences.Expressions || []) {
  const ep = path.join(modelDir, exp.File);
  if (!fs.existsSync(ep)) {
    crossErrors.push(`Missing expression: ${exp.File}`);
  } else {
    const ej = JSON.parse(fs.readFileSync(ep, 'utf8'));
    for (const p of ej.Parameters || []) {
      if (!paramSet.has(p.Id)) {
        crossErrors.push(`exp3 ${exp.Name} unknown param ${p.Id}`);
      }
      if (!Number.isFinite(p.Value) || !['Add','VTS_Add','Multiply','Overwrite'].includes(p.Blend ?? 'Add')) crossErrors.push('Invalid expression operation ' + exp.Name + '/' + p.Id);
    }
  }
}

// Verify .vtube.json
const vtubeFile = fs.readdirSync(modelDir).find((f) => f.endsWith('.vtube.json'));
if (vtubeFile) {
  const vj = JSON.parse(fs.readFileSync(path.join(modelDir, vtubeFile), 'utf8'));
  if (vj.FileReferences?.Model !== model3File) crossErrors.push('VTS model file mismatch');
  if (!/^[0-9a-f]{32}$/i.test(vj.ModelID)) crossErrors.push('Invalid VTS ModelID');
  const hotkeyIds = new Set();
  for (const ps of vj.ParameterSettings || []) {
    if (ps.OutputLive2D && !paramSet.has(ps.OutputLive2D)) {
      crossErrors.push(`vtube.json unknown OutputLive2D ${ps.OutputLive2D}`);
    }
  }
  for (const hk of vj.Hotkeys || []) {
    if (hotkeyIds.has(hk.HotkeyID) || !/^[0-9a-f]{32}$/i.test(hk.HotkeyID)) crossErrors.push('Invalid or repeated HotkeyID ' + hk.Name);
    hotkeyIds.add(hk.HotkeyID);
    if (hk.Action === 'ToggleExpression' && hk.File) {
      const ep = path.join(modelDir, 'expressions', hk.File);
      if (!fs.existsSync(ep)) crossErrors.push(`vtube.json hotkey ${hk.Name} missing ${hk.File}`);
    }
  }
} else if (full) crossErrors.push('Missing .vtube.json');

console.log(
  `[Layer 1] PurismCore ABI v5 valid=${verifyJson.valid} (mocVer=${verifyJson.mocVersion}, ` +
  `drawables=${verifyJson.drawables}, params=${verifyJson.parameters}, parts=${verifyJson.parts}, ` +
  `nanVerts=${verifyJson.nanVerts}) | JSON cross-ref errors: ${crossErrors.length}`
);
if (crossErrors.length > 0) {
  console.error('Cross-reference errors:', crossErrors);
  process.exit(1);
}

// ------------------------------------------------------------------
// LAYER 3: Dump Static Revived Mesh (UVs + Indices) & Evaluate Poses
// ------------------------------------------------------------------
const meshBinPath = path.join(workDir, '_purism_mesh.bin');
const posesTxtPath = path.join(workDir, '_purism_poses.txt');
const evalBinPath = path.join(workDir, '_purism_eval.bin');

evalCore('mesh', mocPath, meshBinPath);

const digest = createHash('sha256').update(fs.readFileSync(mocPath)).digest('hex');
const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'vts_pipeline/work/kouhai_v3.parity_report.json')));
if (report.modelSha256 !== digest) throw Error('Rebuild to refresh pose fixtures for this model');
const labels = {
  overview: ['Neutral','Studio joy','Studio vowelA','Studio puff','AngleX -42','AngleX 42','AngleZ -38','AngleZ 38',
             'Studio grin','Studio pout','Studio wink','Studio lean'],
  expressions: report.poses.filter(p=>/^Studio [a-zA-Z]+$/.test(p.name)).map(p=>p.name),
  locks: [0,5,10,15,20,25,30,35,40,45,50,55].map(n=>'Lock sequence '+n),
  wrists: ['Neutral','AngleX -42','AngleX 42','AngleY -38','AngleY 38','AngleZ -38','AngleZ 38','BodyLeanZ 1',
           'Cursor TL','Cursor TR','Cursor BL','Cursor BR'],
};
if (labels.expressions.length !== 16) throw Error('Missing expression presets');
const SHOWCASE_POSES = labels[mode].map(name=>{
  const {inputs} = report.poses.find(p=>p.name===name);
  return {label: name.replace(/^Studio /,''), params: inputs};
});
fs.writeFileSync(
  posesTxtPath,
  SHOWCASE_POSES.map((p) => Object.entries(p.params).map(([k, v]) => `${k}=${v}`).join('\n')).join('\n---\n')
);
evalCore('eval', mocPath, posesTxtPath, evalBinPath);

// Serve modelDir + outDir + optional master image over localhost ephemeral port for WebGL2 Chromium
const mime = { '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.bin': 'application/octet-stream' };

const RENDER_HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; background: #14161d; color: #eee; font-family: system-ui, sans-serif; }
canvas { display: block; }
</style></head><body>
<canvas id="gl"></canvas>
<script>
const VS = \`#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
layout(location=1) in vec2 aUv;
uniform vec2 uScale;
uniform vec2 uOffset;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos * uScale + uOffset, 0.0, 1.0);
}\`;

// Exact Cubism Premultiplied-Alpha Shader (Normal / Add / Multiply all share identical PMA output!)
const FS_PMA = \`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform sampler2D uMask;
uniform int uMaskMode;
out vec4 outColor;
void main() {
  vec4 t = texture(uTex, vUv);
  float coverage = 1.0;
  if (uMaskMode != 0) {
    coverage = texelFetch(uMask, ivec2(gl_FragCoord.xy), 0).a;
    if (uMaskMode < 0) coverage = 1.0 - coverage;
  }
  vec4 c = t * (uOpacity * coverage);
  if (c.a < 0.002 && max(c.r, max(c.g, c.b)) < 0.002) discard;
  outColor = c;
}\`;

const FS_MASK = \`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
void main() {
  // Cubism's setup-mask shader samples texture alpha even for a zero-color-opacity source.
  outColor = vec4(texture(uTex, vUv).a);
}\`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function link(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

window.renderAll = async function(cfg) {
  const [infoResp, meshResp, evalResp] = await Promise.all([
    fetch('/qa/_info.json').then(r => r.json()),
    fetch('/qa/_purism_mesh.bin').then(r => r.arrayBuffer()),
    fetch('/qa/_purism_eval.bin').then(r => r.arrayBuffer()),
  ]);

  const cv = infoResp.canvas;
  const tileW = cfg.tileW;
  const [cx, cy, windowWidth, windowHeight] = cfg.crop;
  const tileH = Math.round(tileW * windowHeight / windowWidth);
  const glCanvas = document.getElementById('gl');
  glCanvas.width = tileW;
  glCanvas.height = tileH;

  const gl = glCanvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, stencil: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 unavailable');

  const vs = compile(gl, gl.VERTEX_SHADER, VS);
  const progPma = link(gl, vs, compile(gl, gl.FRAGMENT_SHADER, FS_PMA));
  const progMask = link(gl, vs, compile(gl, gl.FRAGMENT_SHADER, FS_MASK));

  const maskTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, maskTexture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tileW, tileH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const maskFbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, maskTexture, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete clip mask framebuffer');
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // Load Straight-Alpha Cubism textures with UNPACK_PREMULTIPLY_ALPHA_WEBGL = true (matching VTube Studio / Unity Cubism SDK!)
  const textures = await Promise.all(cfg.textures.map(trel => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      res(tex);
    };
    img.onerror = rej;
    img.src = '/model/' + trel;
  })));

  // Parse PMSH binary (UVs + Indices straight from PurismCore!)
  const mdv = new DataView(meshResp);
  const nd = mdv.getUint32(4, true);
  if (mdv.getUint32(0, true) !== 0x48534d50 || nd !== infoResp.drawables.length) throw new Error('Unexpected Purism mesh header');
  let moff = 8;
  const vcounts = [], icounts = [];
  for (let i = 0; i < nd; i++) { vcounts.push(mdv.getInt32(moff, true)); moff += 4; }
  for (let i = 0; i < nd; i++) { icounts.push(mdv.getInt32(moff, true)); moff += 4; }

  const glMeshes = [];
  for (let i = 0; i < nd; i++) {
    const vc = vcounts[i], ic = icounts[i];
    const uvs = new Float32Array(meshResp.slice(moff, moff + vc * 8)); moff += vc * 8;
    const idx = new Uint16Array(meshResp.slice(moff, moff + ic * 2)); moff += ic * 2;

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, vc * 8, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

    gl.bindVertexArray(null);
    glMeshes.push({ vao, posBuf, vc, ic, meta: infoResp.drawables[i] });
  }

  // Parse PEVL binary (all evaluated poses straight from PurismCore!)
  const edv = new DataView(evalResp);
  const nposes = edv.getUint32(4, true);
  if (edv.getUint32(0, true) !== 0x4c564550 || nposes !== cfg.labels.length || edv.getUint32(8, true) !== nd) throw new Error('Unexpected Purism evaluation header');
  let eoff = 12 + nd * 4;
  const frames = [];
  for (let p = 0; p < nposes; p++) {
    const ops = new Float32Array(evalResp.slice(eoff, eoff + nd * 4)); eoff += nd * 4;
    const rord = new Int32Array(evalResp.slice(eoff, eoff + nd * 4)); eoff += nd * 4;
    const dflg = new Uint8Array(evalResp.slice(eoff, eoff + nd)); eoff += nd;
    const verts = [];
    for (let i = 0; i < nd; i++) {
      const vc = vcounts[i];
      verts.push(new Float32Array(evalResp.slice(eoff, eoff + vc * 8)));
      eoff += vc * 8;
    }
    frames.push({ ops, rord, dflg, verts });
  }
  if (eoff !== evalResp.byteLength || moff !== meshResp.byteLength) throw new Error('Purism mesh/evaluation size mismatch');

  // Exact Cubism unit-to-NDC transform matching canvasInfo
  const scaleX = 2*cv.ppu/windowWidth;
  const scaleY = 2*cv.ppu/windowHeight;
  const offX = 2*(cv.originX-cx)/windowWidth;
  const offY = 2*(cy-cv.originY)/windowHeight;

  function renderFrame(fr, bgRgba) {
    for (let i = 0; i < nd; i++) {
      gl.bindBuffer(gl.ARRAY_BUFFER, glMeshes[i].posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fr.verts[i]);
    }
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.colorMask(true, true, true, true);
    gl.clearColor(bgRgba[0], bgRgba[1], bgRgba[2], bgRgba[3]);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.BLEND);

    // Build render order sorted list (ascending renderOrder)
    const order = Array.from({ length: nd }, (_, i) => i).sort((a, b) => fr.rord[a] - fr.rord[b]);

    for (const idx of order) {
      const op = fr.ops[idx];
      if (op <= 0.002) continue;
      const m = glMeshes[idx];
      const meta = m.meta;
      const flags = meta.flags;
      const hasMask = meta.masks && meta.masks.length > 0;
      const invMask = (flags & 8) !== 0;

      if (hasMask) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(progMask);
        gl.uniform2f(gl.getUniformLocation(progMask, 'uScale'), scaleX, scaleY);
        gl.uniform2f(gl.getUniformLocation(progMask, 'uOffset'), offX, offY);
        gl.uniform1i(gl.getUniformLocation(progMask, 'uTex'), 0);
        for (const mi of meta.masks) {
          const mm = glMeshes[mi];
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, textures[mm.meta.tex]);
          gl.bindVertexArray(mm.vao);
          gl.drawElements(gl.TRIANGLES, mm.ic, gl.UNSIGNED_SHORT, 0);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }

      if (flags & 1) {
        // Additive (PMA)
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      } else if (flags & 2) {
        // Multiply (PMA): dst * (rgb*a) + dst * (1 - a) = dst * mix(1, rgb, a)
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      } else {
        // Normal (PMA)
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }

      gl.useProgram(progPma);
      gl.uniform2f(gl.getUniformLocation(progPma, 'uScale'), scaleX, scaleY);
      gl.uniform2f(gl.getUniformLocation(progPma, 'uOffset'), offX, offY);
      gl.uniform1i(gl.getUniformLocation(progPma, 'uTex'), 0);
      gl.uniform1i(gl.getUniformLocation(progPma, 'uMask'), 1);
      gl.uniform1i(gl.getUniformLocation(progPma, 'uMaskMode'), hasMask ? (invMask ? -1 : 1) : 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, maskTexture);
      gl.uniform1f(gl.getUniformLocation(progPma, 'uOpacity'), op);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textures[meta.tex]);
      gl.bindVertexArray(m.vao);
      gl.drawElements(gl.TRIANGLES, m.ic, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.STENCIL_TEST);
    gl.finish();
    const err = gl.getError();
    if (err !== gl.NO_ERROR || gl.isContextLost()) throw new Error('WebGL render failed with code ' + err);
  }

  // 1. Compose 4x3 Contact Sheet (V02)
  const cols = 4, rows = Math.ceil(nposes / cols);
  const pad = 12, labelH = 34;
  const sheet = document.createElement('canvas');
  sheet.width = cols * tileW + (cols + 1) * pad;
  sheet.height = rows * (tileH + labelH) + (rows + 1) * pad;
  const sctx = sheet.getContext('2d');
  sctx.fillStyle = '#181b24';
  sctx.fillRect(0, 0, sheet.width, sheet.height);

  const handPixelCounts = [];
  for (let p = 0; p < nposes; p++) {
    // Soft neutral studio gray backdrop so both dark hair and white clothing edges are clearly inspectable
    renderFrame(frames[p], [0.92, 0.93, 0.96, 1.0]);
    const c = p % cols, r = Math.floor(p / cols);
    const x = pad + c * (tileW + pad);
    const y = pad + r * (tileH + labelH + pad);
    sctx.drawImage(glCanvas, x, y);
    if (cfg.inspectWrists) {
      // Difference against a second render with only the original hand ArtMesh
      // muted. A full-opacity layer may still be occluded by foreground hair.
      const pixels = () => {
        const data = new Uint8Array(tileW * tileH * 4);
        gl.readPixels(0,0,tileW,tileH,gl.RGBA,gl.UNSIGNED_BYTE,data);
        return data;
      };
      const actual = pixels();
      const row = {label: cfg.labels[p]};
      for (const side of ['L','R']) {
        const index = glMeshes.findIndex(m=>m.meta.id==='arm_'+side+'_hand_behind');
        if (index<0) throw Error('Missing hand '+side);
        const ops = frames[p].ops.slice();
        ops[index] = 0;
        renderFrame({...frames[p],ops}, [0.92, 0.93, 0.96, 1.0]);
        const muted = pixels();
        let changed = 0;
        for (let i=0; i<muted.length; i+=4) {
          if (Math.max(...[0,1,2].map(j=>Math.abs(actual[i+j]-muted[i+j])))>=12) changed++;
        }
        row[side] = changed;
      }
      handPixelCounts.push(row);
    }
    sctx.fillStyle = '#10131a';
    sctx.fillRect(x, y + tileH, tileW, labelH);
    sctx.fillStyle = '#e8edf8';
    sctx.font = 'bold 16px system-ui, sans-serif';
    sctx.fillText(cfg.labels[p] || ('Pose ' + p), x + 10, y + tileH + 22);
  }
  const sheetDataUrl = sheet.toDataURL('image/png');

  // 2. Neutral Render vs Optional Master SBS (V01)
  renderFrame(frames[0], [0.95, 0.95, 0.97, 1.0]);
  const neutralSnap = document.createElement('canvas');
  neutralSnap.width = tileW; neutralSnap.height = tileH;
  neutralSnap.getContext('2d').drawImage(glCanvas, 0, 0);

  let sbsDataUrl = null;
  let neutralMae = null;
  let neutralNativeMae = null;
  let neutralSheetMae = null;
  let nativeNeutral = null;
  const legacyNeutral = neutralSnap.toDataURL('image/png');
  if (cfg.hasMaster) {
    const mImg = await new Promise((res, rej) => {
      const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = '/master';
    });
    const mCv = document.createElement('canvas');
    mCv.width = tileW; mCv.height = tileH;
    const mctx = mCv.getContext('2d');
    mctx.fillStyle = '#f2f2f7';
    mctx.fillRect(0, 0, tileW, tileH);
    mctx.drawImage(mImg, 0, 0, tileW, tileH);

    function rgbMae(a,b) {
      let total = 0;
      for (let i = 0; i < a.length; i += 4) {
        total += Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2]);
      }
      return total / (a.length / 4 * 3);
    }
    function areaDownsample(context, pixels, width, height) {
      // Integrate the exact source footprint of each tile pixel. This uses
      // identical filtering for both rasters regardless of GPU canvas backend.
      const sx = width / tileW, sy = height / tileH, area = sx * sy;
      const small = context.createImageData(tileW,tileH);
      for (let y = 0; y < tileH; y++) {
        const top = y * sy, bottom = Math.min(height,(y+1)*sy);
        for (let x = 0; x < tileW; x++) {
          const left = x * sx, right = Math.min(width,(x+1)*sx);
          let red = 0, green = 0, blue = 0;
          for (let j = Math.floor(top); j < bottom; j++) {
            const h = Math.min(j+1,bottom) - Math.max(j,top);
            for (let i = Math.floor(left); i < right; i++) {
              const w = h * (Math.min(i+1,right) - Math.max(i,left));
              const p = 4*(j*width+i);
              red += w*pixels[p]; green += w*pixels[p+1]; blue += w*pixels[p+2];
            }
          }
          const p = 4*(y*tileW+x);
          small.data[p] = red/area; small.data[p+1] = green/area; small.data[p+2] = blue/area;
          small.data[p+3] = 255;
        }
      }
      context.putImageData(small,0,0);
    }
    const neutralContext = neutralSnap.getContext('2d');
    neutralMae = rgbMae(mctx.getImageData(0,0,tileW,tileH).data,
      neutralContext.getImageData(0,0,tileW,tileH).data);
    if (mImg.naturalWidth === cv.width && mImg.naturalHeight === cv.height) {
      const native = document.createElement('canvas');
      native.width = cv.width; native.height = cv.height;
      const nc = native.getContext('2d', {willReadFrequently:true});
      nc.fillStyle = '#f2f2f7'; nc.fillRect(0,0,native.width,native.height);
      nc.drawImage(mImg,0,0);
      const referencePixels = nc.getImageData(0,0,native.width,native.height).data;
      areaDownsample(mctx,referencePixels,native.width,native.height);

      glCanvas.width = native.width; glCanvas.height = native.height;
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,maskTexture);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,native.width,native.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.activeTexture(gl.TEXTURE0);
      renderFrame(frames[0], [242/255,242/255,247/255,1]);
      nc.drawImage(glCanvas,0,0);
      const cubismPixels = nc.getImageData(0,0,native.width,native.height).data;
      neutralNativeMae = rgbMae(referencePixels, cubismPixels);
      areaDownsample(neutralContext,cubismPixels,native.width,native.height);
      nativeNeutral = native.toDataURL('image/png');
    } else if (cfg.requireNative) {
      throw new Error('Master dimensions do not match the model canvas');
    }
    const aData = mctx.getImageData(0,0,tileW,tileH).data;
    const bData = neutralContext.getImageData(0,0,tileW,tileH).data;
    const diffCv = document.createElement('canvas');
    diffCv.width = tileW; diffCv.height = tileH;
    const dctx = diffCv.getContext('2d');
    const dImg = dctx.createImageData(tileW, tileH);
    let sumAbs = 0;
    for (let i = 0; i < aData.length; i += 4) {
      const dr = Math.abs(aData[i] - bData[i]);
      const dg = Math.abs(aData[i + 1] - bData[i + 1]);
      const db = Math.abs(aData[i + 2] - bData[i + 2]);
      sumAbs += (dr + dg + db) / 3;
      dImg.data[i] = Math.min(255, Math.round(dr * 3.5));
      dImg.data[i + 1] = Math.min(255, Math.round(dg * 3.5));
      dImg.data[i + 2] = Math.min(255, Math.round(db * 3.5));
      dImg.data[i + 3] = 255;
    }
    dctx.putImageData(dImg, 0, 0);
    neutralSheetMae = sumAbs / (tileW * tileH);

    const sbs = document.createElement('canvas');
    sbs.width = tileW * 3 + 40; sbs.height = tileH + 56;
    const sbctx = sbs.getContext('2d');
    sbctx.fillStyle = '#181b24';
    sbctx.fillRect(0, 0, sbs.width, sbs.height);
    sbctx.drawImage(mCv, 10, 10);
    sbctx.drawImage(neutralSnap, tileW + 20, 10);
    sbctx.drawImage(diffCv, tileW * 2 + 30, 10);
    sbctx.fillStyle = '#e8edf8';
    sbctx.font = 'bold 18px system-ui, sans-serif';
    sbctx.fillText('Source Reference Artwork', 14, tileH + 38);
    sbctx.fillText('PurismCore ABI v5 .moc3 Render (Neutral)', tileW + 24, tileH + 38);
    sbctx.fillText('3.5x difference · ' + (neutralNativeMae === null ? 'sheet' : 'native') + ' MAE ' +
      (neutralNativeMae ?? neutralSheetMae).toFixed(2) + '/255', tileW * 2 + 34, tileH + 38);
    sbsDataUrl = sbs.toDataURL('image/png');
  } else {
    sbsDataUrl = neutralSnap.toDataURL('image/png');
  }

  return { handPixelCounts, sheetDataUrl, sbsDataUrl, legacyNeutral, nativeNeutral, neutralMae, neutralNativeMae, neutralSheetMae, tileW, tileH };
};
</script></body></html>`;

fs.writeFileSync(path.join(workDir, '_info.json'), infoOut);

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(RENDER_HTML);
    return;
  }
  if (url === '/master' && masterPath && fs.existsSync(masterPath)) {
    const ext = path.extname(masterPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(masterPath).pipe(res);
    return;
  }
  let fp = null;
  if (url.startsWith('/model/')) fp = path.join(modelDir, url.slice('/model/'.length));
  else if (url.startsWith('/qa/')) fp = path.join(workDir, url.slice('/qa/'.length));
  const allowed = [meshBinPath, evalBinPath, path.join(workDir, '_info.json'), ...texRelList.map(f=>path.join(modelDir, f))];
  if (fp && allowed.includes(fp) && fs.existsSync(fp)) {
    const ext = path.extname(fp).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

function findBrowser() {
  const candidates = [process.env.CHROMIUM_EXECUTABLE_PATH];
  for (const base of [process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean)) {
    candidates.push(path.join(base,'Google/Chrome/Application/chrome.exe'),
      path.join(base,'Microsoft/Edge/Application/msedge.exe'));
  }
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

const browser = await chromium.launch({
  executablePath: findBrowser(),
  headless: true,
  args: ['--no-proxy-server', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  page.on('pageerror', (e) => console.error('[browser pageerror]', e));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  const res = await page.evaluate(
    (cfg) => window.renderAll(cfg),
    {
      inspectWrists: mode==='wrists', tileW: crops[mode][4], crop: crops[mode],
      textures: texRelList,
      labels: SHOWCASE_POSES.map((p) => p.label),
      hasMaster: Boolean(masterPath && fs.existsSync(masterPath)),
      requireNative: full,
    }
  );

  const savePng = (dataUrl, filePath) => {
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
  };
  const v01Path = path.join(outDir, mode==='overview' ? 'neutral_sbs.png' : 'first_frame.png');
  const v02Path = path.join(outDir, mode + '.png');
  savePng(res.sbsDataUrl, v01Path);
  savePng(res.sheetDataUrl, v02Path);
  savePng(res.legacyNeutral, path.join(workDir, 'legacy_neutral.png'));
  if (res.nativeNeutral) savePng(res.nativeNeutral, path.join(workDir, 'native_neutral.png'));

  const report = {
    modelName,
    layer1: verifyJson,
    mocSha256: createHash('sha256').update(fs.readFileSync(mocPath)).digest('hex'),
    handPixelCounts: res.handPixelCounts,
    tileWidth: res.tileW,
    tileHeight: res.tileH,
    poseLabels: SHOWCASE_POSES.map(p => p.label),
    crossErrors,
    neutralMae: res.neutralMae,
    neutralNativeMae: res.neutralNativeMae,
    neutralSheetMae: res.neutralSheetMae,
    nativeComparison: res.neutralNativeMae === null ? null : {
      width: infoJson.canvas.width, height: infoJson.canvas.height,
      metric: 'Full-frame mean absolute RGB channel error, 8-bit sRGB, native pixel registration',
      backgroundRGB: [242,242,247],
    },
    outputs: { firstFrame: path.basename(v01Path), posesSheet: path.basename(v02Path) },
  };
  fs.writeFileSync(path.join(outDir, 'qa_report.json'), JSON.stringify(report, null, 2));
  console.log(`[Layer 3] Rendered pure PurismCore .moc3 QA sheets:`);
  console.log(`  -> ${v01Path}${res.neutralMae !== null ? ` (Neutral MAE=${res.neutralMae.toFixed(2)}/255)` : ''}`);
  if (res.neutralNativeMae !== null) console.log('  Native ' + infoJson.canvas.width + 'x' + infoJson.canvas.height +
    ' RGB MAE=' + res.neutralNativeMae.toFixed(5) + '/255, downsampled SBS MAE=' + res.neutralSheetMae.toFixed(5) + '/255');
  console.log(`  -> ${v02Path}`);
} finally {
  await browser.close();
  server.close();
}
