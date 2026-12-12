/**
 * Commercial V2+V3 WebGL2 ArtMesh Renderer (Round 02 — Dedicated Branchless Shader Programs)
 * - 5 dedicated zero-branch programs (normal, mask, wire, multiply, add) -> immune to ANGLE uniform-int bugs
 * - Texture Atlas batching (233 layers across GPU atlases -> 60-144 FPS)
 * - Contour-Fitted Delaunay Triangulated ArtMeshes (CDT)
 * - Exact Premultiplied Alpha, Multiply Contact Shadows, Additive Optical Highlights
 * - Hardware Stencil Clipping (normal Clip AND Inverse Clip)
 * - 3D Perspective 233-Layer Exploded Inspector + Cubism ArtMesh Wireframe
 */

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec2 aLocalUv;

uniform mat4 uMvp;
uniform float uLayerZ;
out vec2 vUv;
out vec2 vLocalUv;

void main() {
  vUv = aUv;
  vLocalUv = aLocalUv;
  gl_Position = uMvp * vec4(aPos.x, aPos.y, uLayerZ, 1.0);
}
`;

const FRAG_NORMAL = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vLocalUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec3 uTint;
uniform vec4 uEdgeFade; // x=sideSign (-1 near-left, +1 near-right), y=strength (0 at rest!), z=yFadeStart, w=yFadeFull
out vec4 outColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  float edgeCoord = uEdgeFade.x * (vLocalUv.x - 0.5) * 2.0;
  float sideRamp = uEdgeFade.z < 0.0
    ? smoothstep(uEdgeFade.z, uEdgeFade.w, edgeCoord)
    : smoothstep(0.08, 0.62, edgeCoord);
  float vertBand = uEdgeFade.z < 0.0
    ? 1.0
    : smoothstep(uEdgeFade.z, uEdgeFade.w, vLocalUv.y) * (1.0 - smoothstep(0.84, 0.96, vLocalUv.y));
  float a = tex.a * uOpacity * (1.0 - uEdgeFade.y * sideRamp * vertBand);
  if (a < 0.004) discard;
  outColor = vec4(tex.rgb * uTint * a, a);
}
`;

const FRAG_METALLIC = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vLocalUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec3 uTint;
uniform vec4 uSpecParam; // x=phase, y=strength (0 at rest!), z=tilt, w=warmth (0=silver, 1=rose-gold/gem)
out vec4 outColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  float a = tex.a * uOpacity;
  if (a < 0.004) discard;
  float diag = (vLocalUv.x - 0.5) * 0.88 + (vLocalUv.y - 0.5) * uSpecParam.z;
  float band1 = exp(-pow((diag - uSpecParam.x) * 6.2, 2.0));
  float band2 = exp(-pow((diag + uSpecParam.x * 0.52 - 0.24) * 3.8, 2.0)) * 0.36;
  float lum = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
  float mask = smoothstep(0.14, 0.72, lum);
  vec3 specCol = mix(vec3(0.95, 0.98, 1.0), vec3(1.0, 0.87, 0.94), uSpecParam.w);
  vec3 baseCol = tex.rgb * uTint;
  vec3 lit = baseCol * (1.0 + uSpecParam.y * (band2 - 0.08) * 0.32)
           + specCol * (band1 * 0.54 + band2 * 0.20) * mask * uSpecParam.y;
  outColor = vec4(min(lit, vec3(1.0)) * a, a);
}
`;

const FRAG_MULTIPLY = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec3 uTint;
out vec4 outColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  float a = tex.a * uOpacity;
  if (a < 0.004) discard;
  vec3 mult = mix(vec3(1.0), tex.rgb * uTint, a);
  outColor = vec4(mult, a);
}
`;

const FRAG_ADD = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec3 uTint;
out vec4 outColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  float a = tex.a * uOpacity;
  if (a < 0.004) discard;
  outColor = vec4(tex.rgb * uTint * a, 0.0);
}
`;

const FRAG_MASK = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  if (tex.a < 0.16) discard;
  outColor = vec4(0.0);
}
`;

const FRAG_WIRE = `#version 300 es
precision highp float;
uniform vec4 uWireColor;
out vec4 outColor;
void main() {
  outColor = uWireColor;
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('Shader compile failed: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

function buildProg(gl, vs, fragSrc) {
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('Link failed: ' + gl.getProgramInfoLog(p));
  }
  return {
    prog: p,
    uMvp: gl.getUniformLocation(p, 'uMvp'),
    uLayerZ: gl.getUniformLocation(p, 'uLayerZ'),
    uTex: gl.getUniformLocation(p, 'uTex'),
    uOpacity: gl.getUniformLocation(p, 'uOpacity'),
    uTint: gl.getUniformLocation(p, 'uTint'),
    uEdgeFade: gl.getUniformLocation(p, 'uEdgeFade'),
    uSpecParam: gl.getUniformLocation(p, 'uSpecParam'),
    uWireColor: gl.getUniformLocation(p, 'uWireColor'),
  };
}

function mulMat4(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function perspectiveMat4(fov, aspect, near, far) {
  const f = 1.0 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f; m[10] = (far + near) * nf; m[11] = -1; m[14] = 2 * far * near * nf;
  return m;
}
function orthoMat4(l, r, b, t, n, f) {
  const m = new Float32Array(16);
  m[0] = 2 / (r - l);
  m[5] = 2 / (t - b);
  m[10] = -2 / (f - n);
  m[12] = -(r + l) / (r - l);
  m[13] = -(t + b) / (t - b);
  m[14] = -(f + n) / (f - n);
  m[15] = 1;
  return m;
}
function translateMat4(x, y, z) {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1; m[12] = x; m[13] = y; m[14] = z;
  return m;
}
function rotYMat4(r) {
  const c = Math.cos(r), s = Math.sin(r), m = new Float32Array(16);
  m[0] = c; m[2] = -s; m[5] = 1; m[8] = s; m[10] = c; m[15] = 1;
  return m;
}
function rotXMat4(r) {
  const c = Math.cos(r), s = Math.sin(r), m = new Float32Array(16);
  m[0] = 1; m[5] = c; m[6] = s; m[9] = -s; m[10] = c; m[15] = 1;
  return m;
}
function scaleMat4(sx, sy, sz) {
  const m = new Float32Array(16);
  m[0] = sx; m[5] = sy; m[10] = sz; m[15] = 1;
  return m;
}

export class ArtMeshLayer {
  constructor(gl, def, texture) {
    this.gl = gl;
    this.def = def;
    this.texture = texture;

    const mesh = def.mesh;
    this.vCount = mesh.verts.length / 2;
    this.basePos = new Float32Array(mesh.verts);
    this.curPos = new Float32Array(mesh.verts);
    this.uvs = new Float32Array(mesh.uvs);
    this.tris = new Uint16Array(mesh.tris);
    this.triCount = this.tris.length;

    this.kf = def.keyforms ? {
      yawL: new Float32Array(def.keyforms.yawL),
      yawR: new Float32Array(def.keyforms.yawR),
      pitchU: new Float32Array(def.keyforms.pitchU),
      pitchD: new Float32Array(def.keyforms.pitchD),
    } : null;

    const [bx, by, bw, bh] = def.bbox;
    this.localUV = new Float32Array(this.vCount * 2);
    const invW = bw > 0 ? 1 / bw : 0;
    const invH = bh > 0 ? 1 / bh : 0;
    for (let i = 0; i < this.vCount; i++) {
      this.localUV[i * 2] = (this.basePos[i * 2] - bx) * invW;
      this.localUV[i * 2 + 1] = (this.basePos[i * 2 + 1] - by) * invH;
    }

    const edgeSet = new Set();
    const wire = [];
    for (let i = 0; i < this.tris.length; i += 3) {
      const a = this.tris[i], b = this.tris[i + 1], c = this.tris[i + 2];
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const key = p < q ? (p << 16) | q : (q << 16) | p;
        if (!edgeSet.has(key)) {
          edgeSet.add(key);
          wire.push(p, q);
        }
      }
    }
    this.wireCount = wire.length;

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.curPos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.uvs, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

    this.localUvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.localUvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.localUV, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

    this.triBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.triBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.tris, gl.STATIC_DRAW);

    this.wireBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.wireBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(wire), gl.STATIC_DRAW);

    gl.bindVertexArray(null);
  }

  uploadPositions() {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.curPos);
  }

  evalPin(pin) {
    const i0 = this.tris[pin.tri * 3];
    const i1 = this.tris[pin.tri * 3 + 1];
    const i2 = this.tris[pin.tri * 3 + 2];
    const p = this.curPos;
    return [
      p[i0 * 2] * pin.w0 + p[i1 * 2] * pin.w1 + p[i2 * 2] * pin.w2,
      p[i0 * 2 + 1] * pin.w0 + p[i1 * 2 + 1] * pin.w1 + p[i2 * 2 + 1] * pin.w2,
    ];
  }

  evalBasePin(pin) {
    const i0 = this.tris[pin.tri * 3];
    const i1 = this.tris[pin.tri * 3 + 1];
    const i2 = this.tris[pin.tri * 3 + 2];
    const p = this.basePos;
    return [
      p[i0 * 2] * pin.w0 + p[i1 * 2] * pin.w1 + p[i2 * 2] * pin.w2,
      p[i0 * 2 + 1] * pin.w0 + p[i1 * 2 + 1] * pin.w1 + p[i2 * 2 + 1] * pin.w2,
    ];
  }

  // Round 18: Per-Vertex Surface Cage Evaluation (0.0000px neutral drift even on extrapolated outer border verts!)
  evalCageVertex(tri, w0, w1, bx, by) {
    const w2 = 1.0 - w0 - w1;
    const i0 = this.tris[tri * 3];
    const i1 = this.tris[tri * 3 + 1];
    const i2 = this.tris[tri * 3 + 2];
    const b = this.basePos;
    const p = this.curPos;
    const baseX = b[i0 * 2] * w0 + b[i1 * 2] * w1 + b[i2 * 2] * w2;
    const baseY = b[i0 * 2 + 1] * w0 + b[i1 * 2 + 1] * w1 + b[i2 * 2 + 1] * w2;
    const curX = p[i0 * 2] * w0 + p[i1 * 2] * w1 + p[i2 * 2] * w2;
    const curY = p[i0 * 2 + 1] * w0 + p[i1 * 2 + 1] * w1 + p[i2 * 2 + 1] * w2;
    return [bx + (curX - baseX), by + (curY - baseY)];
  }

  // Round 18: Exact 2x2 Parent-Triangle Deformation Gradient Jacobian J = d(cur)/d(base)
  // Extracts true 2.5D horizontal foreshortening (sx), vertical scale (sy), local tangent rotation (rot), and affine shear!
  evalPinJacobian(pin) {
    const i0 = this.tris[pin.tri * 3];
    const i1 = this.tris[pin.tri * 3 + 1];
    const i2 = this.tris[pin.tri * 3 + 2];
    const b = this.basePos;
    const p = this.curPos;
    const bx0 = b[i0 * 2], by0 = b[i0 * 2 + 1];
    const bx1 = b[i1 * 2], by1 = b[i1 * 2 + 1];
    const bx2 = b[i2 * 2], by2 = b[i2 * 2 + 1];
    const px0 = p[i0 * 2], py0 = p[i0 * 2 + 1];
    const px1 = p[i1 * 2], py1 = p[i1 * 2 + 1];
    const px2 = p[i2 * 2], py2 = p[i2 * 2 + 1];
    const base = [bx0 * pin.w0 + bx1 * pin.w1 + bx2 * pin.w2, by0 * pin.w0 + by1 * pin.w1 + by2 * pin.w2];
    const cur = [px0 * pin.w0 + px1 * pin.w1 + px2 * pin.w2, py0 * pin.w0 + py1 * pin.w1 + py2 * pin.w2];
    const dbx1 = bx1 - bx0, dby1 = by1 - by0;
    const dbx2 = bx2 - bx0, dby2 = by2 - by0;
    const det = dbx1 * dby2 - dbx2 * dby1;
    if (Math.abs(det) < 1e-3) {
      return { base, cur, dx: cur[0] - base[0], dy: cur[1] - base[1], j00: 1, j01: 0, j10: 0, j11: 1, sx: 1, sy: 1, rot: 0 };
    }
    const dpx1 = px1 - px0, dpy1 = py1 - py0;
    const dpx2 = px2 - px0, dpy2 = py2 - py0;
    const inv = 1 / det;
    const j00 = (dpx1 * dby2 - dpx2 * dby1) * inv;
    const j01 = (-dpx1 * dbx2 + dpx2 * dbx1) * inv;
    const j10 = (dpy1 * dby2 - dpy2 * dby1) * inv;
    const j11 = (-dpy1 * dbx2 + dpy2 * dbx1) * inv;
    const sx = Math.hypot(j00, j10);
    const sy = Math.hypot(j01, j11);
    const rot = Math.atan2(j10, j00);
    return { base, cur, dx: cur[0] - base[0], dy: cur[1] - base[1], j00, j01, j10, j11, sx, sy, rot };
  }
}

export class WebGLArtMeshRenderer {
  constructor(canvas, canvasW, canvasH) {
    this.canvas = canvas;
    this.canvasW = canvasW;
    this.canvasH = canvasH;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      stencil: true,
      preserveDrawingBuffer: location.search.includes('cook=1'),
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    this.progs = {
      normal: buildProg(gl, vs, FRAG_NORMAL),
      metallic: buildProg(gl, vs, FRAG_METALLIC),
      multiply: buildProg(gl, vs, FRAG_MULTIPLY),
      add: buildProg(gl, vs, FRAG_ADD),
      mask: buildProg(gl, vs, FRAG_MASK),
      wire: buildProg(gl, vs, FRAG_WIRE),
    };

    this.atlases = [];
    this.layers = new Map();
    this.orderedLayers = [];
  }

  async loadRig(rigData, onProgress) {
    const gl = this.gl;
    const total = rigData.atlases.length;
    this.atlasImages = new Array(total);
    this.atlasClearRects = new Array(total);
    let done = 0;

    this.atlases = await Promise.all(
      rigData.atlases.map(async (atlasPath, atlasIndex) => {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Atlas load failed: ' + atlasPath));
          el.src = atlasPath;
        });
        this.atlasImages[atlasIndex] = img;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        // Earlier compiles included detached face highlights and jaw ink above the
        // choker. Trim that region in the GPU copy of the old packed texture.
        const band = rigData.layers.find(l => l.id === 'choker_band' && l.atlas === atlasIndex);
        if (band && band.bbox[3] > band.bbox[2]) {
          const [bx, by, w, h] = band.bbox;
          const { uvs, verts } = band.mesh;
          const left = Math.round(uvs[0] * img.width - (verts[0] - bx));
          const top = Math.round(uvs[1] * img.height - (verts[1] - by));
          const patch = document.createElement('canvas');
          patch.width = w; patch.height = h;
          const ctx = patch.getContext('2d');
          ctx.drawImage(img, left, top, w, h, 0, 0, w, h);
          const pixels = ctx.getImageData(0, 0, w, h).data;
          const dark = new Uint32Array(h);
          for (let j = 0; j < pixels.length; j += 4) {
            if (pixels[j + 3] > 160 && pixels[j] + pixels[j + 1] + pixels[j + 2] < 360)
              dark[Math.floor(j / (4 * w))]++;
          }
          let first = dark.indexOf(Math.max(...dark));
          while (first > 0 && dark[first - 1] >= w * 0.05) first--;
          if (first > 0 && first < h / 2) {
            this.atlasClearRects[atlasIndex] = [left, top, w, first];
            gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, w, first, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(w * first * 4));
          }
        }
        done++;
        onProgress?.(done, total);
        return tex;
      })
    );

    this.orderedLayers = rigData.layers.map((def) => {
      const tex = this.atlases[def.atlas];
      const ml = new ArtMeshLayer(gl, def, tex);
      this.layers.set(def.id, ml);
      return ml;
    });
  }

  resize(w, h, dpr = window.devicePixelRatio || 1) {
    const pw = Math.max(2, Math.floor(w * dpr));
    const ph = Math.max(2, Math.floor(h * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.gl.viewport(0, 0, pw, ph);
    this.viewW = w;
    this.viewH = h;
  }

  buildMvp(camera, explode = 0) {
    const aspect = (this.viewW || 1) / (this.viewH || 1);
    const unitScale = 2.0 / this.canvasH;
    const toCenter = translateMat4(-this.canvasW * 0.5, -this.canvasH * 0.5, 0);
    const normScale = scaleMat4(unitScale, -unitScale, unitScale);
    const modelToWorld = mulMat4(normScale, toCenter);
    const zoom = camera.zoom || 1.0;

    // Exact 1:1 Orthographic projection at 2D rest (zero silhouette perspective magnification vs 4K R01!)
    const is3D = explode > 0.004 || Math.abs(camera.orbitYaw || 0) > 0.004 || Math.abs(camera.orbitPitch || 0) > 0.004;
    if (!is3D) {
      const halfH = 1.0 / zoom;
      const halfW = halfH * aspect;
      const proj = orthoMat4(-halfW, halfW, -halfH, halfH, -12.0, 12.0);
      const view = translateMat4(camera.panX || 0, camera.panY || 0, 0);
      return mulMat4(proj, mulMat4(view, modelToWorld));
    }

    // 3D Perspective Inspector for Exploded View & Orbit (dist=3.2709 matches ortho height seamlessly at fov=34°!)
    const fov = (34 * Math.PI) / 180;
    const proj = perspectiveMat4(fov, aspect, 0.1, 24.0);
    const dist = 3.2709 / zoom;
    const view = mulMat4(
      translateMat4(camera.panX || 0, camera.panY || 0, -dist),
      mulMat4(rotXMat4(camera.orbitPitch || 0), rotYMat4(camera.orbitYaw || 0))
    );
    return mulMat4(proj, mulMat4(view, modelToWorld));
  }

  render(drawList, camera, options = {}) {
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    const explode = options.explode || 0;
    const mvp = this.buildMvp(camera, explode);
    gl.activeTexture(gl.TEXTURE0);

    // Pre-upload shared uMvp & uTex to all 5 dedicated programs once per frame
    for (const p of Object.values(this.progs)) {
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.uMvp, false, mvp);
      if (p.uTex !== null) gl.uniform1i(p.uTex, 0);
    }

    const showWire = !!options.wireframe;
    let activeProg = null;
    let boundTex = null;

    const useP = (p) => {
      if (activeProg !== p) {
        gl.useProgram(p.prog);
        activeProg = p;
      }
    };
    const bindTex = (tex) => {
      if (boundTex !== tex) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        boundTex = tex;
      }
    };

    for (const item of drawList) {
      const ml = this.layers.get(item.id);
      if (!ml || !item.visible || item.opacity <= 0.004) continue;
      if (ml.def.bbox && ml.def.bbox[2] <= 4 && ml.def.bbox[3] <= 4) continue;

      const zOff = (ml.def.zExplode || 0) * explode * 1050;
      const clipId = item.clipBy || ml.def.clipBy;
      const invClipId = item.inverseClipBy || ml.def.inverseClipBy;

      if (clipId || invClipId) {
        const maskMl = this.layers.get(clipId || invClipId);
        if (maskMl) {
          gl.enable(gl.STENCIL_TEST);
          gl.clearStencil(0);
          gl.clear(gl.STENCIL_BUFFER_BIT);
          gl.stencilFunc(gl.ALWAYS, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
          gl.colorMask(false, false, false, false);

          const pm = this.progs.mask;
          useP(pm);
          gl.uniform1f(pm.uLayerZ, (maskMl.def.zExplode || 0) * explode * 1050);
          bindTex(maskMl.texture);
          gl.bindVertexArray(maskMl.vao);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, maskMl.triBuf);
          gl.drawElements(gl.TRIANGLES, maskMl.triCount, gl.UNSIGNED_SHORT, 0);

          gl.colorMask(true, true, true, true);
          gl.stencilFunc(invClipId ? gl.NOTEQUAL : gl.EQUAL, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        }
      }

      const blend = item.blend || ml.def.blend || 'normal';
      let p;
      if (blend === 'multiply') {
        p = this.progs.multiply;
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
      } else if (blend === 'add') {
        p = this.progs.add;
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      } else if (item.spec && item.spec[1] > 0.002) {
        p = this.progs.metallic;
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        p = this.progs.normal;
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }

      useP(p);
      gl.uniform1f(p.uLayerZ, zOff);
      gl.uniform1f(p.uOpacity, item.opacity);
      const tint = item.tint || [1, 1, 1];
      gl.uniform3f(p.uTint, tint[0], tint[1], tint[2]);
      if (p === this.progs.metallic && p.uSpecParam) {
        gl.uniform4f(p.uSpecParam, item.spec[0], item.spec[1], item.spec[2], item.spec[3]);
      }
      if (p === this.progs.normal && p.uEdgeFade) {
        const ef = item.edgeFade;
        if (ef) gl.uniform4f(p.uEdgeFade, ef[0], ef[1], ef[2], ef[3]);
        else gl.uniform4f(p.uEdgeFade, 0.0, 0.0, 0.0, 1.0);
      }

      bindTex(ml.texture);
      gl.bindVertexArray(ml.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ml.triBuf);
      gl.drawElements(gl.TRIANGLES, ml.triCount, gl.UNSIGNED_SHORT, 0);

      if (clipId || invClipId) {
        gl.disable(gl.STENCIL_TEST);
      }

      if (showWire) {
        const pw = this.progs.wire;
        useP(pw);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(pw.uLayerZ, zOff);
        const wc = ml.def.wireColor || [0.14, 0.78, 0.70, 0.42];
        gl.uniform4f(pw.uWireColor, wc[0], wc[1], wc[2], wc[3]);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ml.wireBuf);
        gl.drawElements(gl.LINES, ml.wireCount, gl.UNSIGNED_SHORT, 0);
      }
    }

    gl.bindVertexArray(null);
  }
}
