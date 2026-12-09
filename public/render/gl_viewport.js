/**
 * Dual-layer Spatial Viewport:
 * Layer 1 (WebGL2): Full-bleed projective texture mapping onto 3D geometry + camera frustum + floor metric grid
 * Layer 2 (Canvas2D): High-DPI vanishing vectors, metric callout dimensions, 4-corner un-warp quad, and 4x Pixel Loupe
 */

import { solveHomography4pt, applyHomography } from '../core/math3d.mjs';

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec3 vNormal;
void main() {
  vWorldPos = aPos;
  vNormal = aNormal;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const FS_SRC = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;

uniform sampler2D uPhotoTex;
uniform vec2 uImgSize;
uniform vec3 uPhotoCamPos;
uniform mat3 uPhotoRcw;
uniform float uPhotoFpx;
uniform vec2 uPhotoPrincipal;
uniform int uRenderMode; // 0 = Projective Photo, 1 = Clay + Grid, 2 = Wireframe

out vec4 fragColor;

void main() {
  if (uRenderMode == 2) {
    fragColor = vec4(0.22, 0.74, 0.97, 0.35);
    return;
  }

  vec3 n = normalize(vNormal);
  vec3 lightDir = normalize(vec3(0.45, -0.55, 0.72));
  float ndotl = 0.52 + 0.48 * max(0.0, dot(n, lightDir));

  // Metric 1m architectural floor grid cue
  float gx = abs(fract(vWorldPos.x - 0.5) - 0.5);
  float gy = abs(fract(vWorldPos.y - 0.5) - 0.5);
  float lineMask = 1.0 - smoothstep(0.0, 0.025, min(gx, gy));

  // Warm daylight studio clay when in CAD Clay mode
  if (uRenderMode == 1) {
    vec3 clay = vec3(0.84, 0.82, 0.78) * (0.58 + 0.42 * max(0.0, dot(n, lightDir)));
    clay = mix(clay, vec3(0.0, 0.28, 1.0), lineMask * (abs(n.z) > 0.8 ? 0.30 : 0.08));
    fragColor = vec4(clay, 1.0);
    return;
  }

  // Inverse Projective Texture Projection using calibrated photo camera
  vec3 rel = vWorldPos - uPhotoCamPos;
  vec3 pCam = uPhotoRcw * rel;

  vec3 baseClay = vec3(0.76, 0.74, 0.70) * ndotl;
  if (pCam.z <= 0.05) {
    fragColor = vec4(baseClay, 1.0);
    return;
  }

  float uPx = uPhotoPrincipal.x + uPhotoFpx * (pCam.x / pCam.z);
  float vPx = uPhotoPrincipal.y + uPhotoFpx * (pCam.y / pCam.z);
  vec2 uv = vec2(uPx / uImgSize.x, vPx / uImgSize.y);

  // Soft vignette fallback for geometry extending outside camera sensor bounds
  float inBounds = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  vec3 rayToFrag = normalize(rel);
  float facing = clamp(-dot(n, rayToFrag) * 2.5, 0.0, 1.0);

  vec3 texCol = texture(uPhotoTex, clamp(uv, 0.001, 0.999)).rgb;
  vec3 outCol = mix(baseClay, texCol, inBounds * mix(0.25, 1.0, facing));
  outCol = mix(outCol, vec3(0.0, 0.28, 1.0), lineMask * (abs(n.z) > 0.8 ? 0.14 : 0.0));
  fragColor = vec4(outCol, 1.0);
}`;

const LINE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 fragColor;
void main() { fragColor = uColor; }`;

function compileProgram(gl, vsSrc, fsSrc) {
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

function mat4Perspective(fovYRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4LookAt(eye, target, up) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const z = norm(sub(eye, target));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
    -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
    -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]),
    1,
  ]);
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function buildBoxGeometry(boxes) {
  const verts = [];
  const edges = [];

  for (const b of boxes) {
    const x0 = Math.min(b.minX, b.maxX), x1 = Math.max(b.minX, b.maxX);
    const y0 = Math.min(b.minY, b.maxY), y1 = Math.max(b.minY, b.maxY);
    const z0 = Math.min(b.minZ, b.maxZ), z1 = Math.max(b.minZ, b.maxZ);

    const faces = [
      // +Z Top
      { n: [0, 0, 1], p: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
      // -Z Bottom
      { n: [0, 0, -1], p: [[x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]] },
      // -Y Front
      { n: [0, -1, 0], p: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]] },
      // +Y Back
      { n: [0, 1, 0], p: [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]] },
      // +X Right
      { n: [1, 0, 0], p: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]] },
      // -X Left
      { n: [-1, 0, 0], p: [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]] },
    ];

    for (const f of faces) {
      const idx = [0, 1, 2, 0, 2, 3];
      for (const k of idx) {
        verts.push(...f.p[k], ...f.n);
      }
    }

    const c = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    const pairs = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    for (const [i, j] of pairs) edges.push(...c[i], ...c[j]);
  }
  return {
    triData: new Float32Array(verts),
    triCount: verts.length / 6,
    edgeData: new Float32Array(edges),
    edgeCount: edges.length / 3,
  };
}

export class SpatialViewport {
  constructor(glCanvas, overlayCanvas) {
    this.glCanvas = glCanvas;
    this.overlay = overlayCanvas;
    this.gl = glCanvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true });
    if (!this.gl) throw new Error('WebGL2 unavailable');

    this.prog = compileProgram(this.gl, VS_SRC, FS_SRC);
    this.lineProg = compileProgram(this.gl, LINE_VS, LINE_FS);

    this.photoTex = this.gl.createTexture();
    this.meshVao = this.gl.createVertexArray();
    this.meshVbo = this.gl.createBuffer();
    this.lineVao = this.gl.createVertexArray();
    this.lineVbo = this.gl.createBuffer();
    this.frustumVbo = this.gl.createBuffer();

    this.triCount = 0;
    this.edgeCount = 0;
    this.frustumCount = 0;

    // 3D Orbit camera state (architectural Z-up!)
    this.orbit = {
      target: [2.6, 3.0, 1.2],
      yaw: -0.78,
      pitch: 0.34,
      dist: 6.2,
      fovDeg: 44,
    };

    this.photoCanvas = null; // Source offscreen canvas for pixel sampling & GL texture
    this.renderMode = 0;     // 0=Photo Projected, 1=Clay, 2=Wire
    this.view3D = false;     // false=Calibrated Photo 2D+Overlay, true=WebGL2 3D Orbit
    this.showWireOverlay = true;
  }

  setPhotoSource(sourceEl) {
    const off = document.createElement('canvas');
    off.width = sourceEl.naturalWidth || sourceEl.width;
    off.height = sourceEl.naturalHeight || sourceEl.height;
    const octx = off.getContext('2d');
    octx.drawImage(sourceEl, 0, 0);
    this.photoCanvas = off;

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.photoTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, off);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  updateGeometry(boxes, cam) {
    const gl = this.gl;
    const geom = buildBoxGeometry(boxes);
    this.triCount = geom.triCount;
    this.edgeCount = geom.edgeCount;

    gl.bindVertexArray(this.meshVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, geom.triData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);

    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, geom.edgeData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

    // Build camera frustum cone in world space
    if (cam) {
      const fDepth = 0.85;
      const halfW = (cam.width * 0.5 / cam.fPx) * fDepth;
      const halfH = (cam.height * 0.5 / cam.fPx) * fDepth;
      const cornersCam = [
        [-halfW, -halfH, fDepth],
        [halfW, -halfH, fDepth],
        [halfW, halfH, fDepth],
        [-halfW, halfH, fDepth],
      ];
      const toWorld = (v) => [
        cam.camPos[0] + cam.Rwc[0][0] * v[0] + cam.Rwc[0][1] * v[1] + cam.Rwc[0][2] * v[2],
        cam.camPos[1] + cam.Rwc[1][0] * v[0] + cam.Rwc[1][1] * v[1] + cam.Rwc[1][2] * v[2],
        cam.camPos[2] + cam.Rwc[2][0] * v[0] + cam.Rwc[2][1] * v[1] + cam.Rwc[2][2] * v[2],
      ];
      const cw = cornersCam.map(toWorld);
      const cp = cam.camPos;
      const flines = [
        ...cp, ...cw[0], ...cp, ...cw[1], ...cp, ...cw[2], ...cp, ...cw[3],
        ...cw[0], ...cw[1], ...cw[1], ...cw[2], ...cw[2], ...cw[3], ...cw[3], ...cw[0],
      ];
      this.frustumCount = flines.length / 3;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.frustumVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(flines), gl.STATIC_DRAW);
    }
  }

  snapOrbitToPhoto(cam, boxes = []) {
    if (!cam) return;
    // Center orbit target on mean of scene geometry in front of photo camera
    let cx = 2.5, cy = 3.0, cz = 1.2;
    if (boxes.length) {
      cx = boxes.reduce((s, b) => s + (b.minX + b.maxX) * 0.5, 0) / boxes.length;
      cy = boxes.reduce((s, b) => s + (b.minY + b.maxY) * 0.5, 0) / boxes.length;
      cz = Math.max(0.8, boxes.reduce((s, b) => s + (b.minZ + b.maxZ) * 0.5, 0) / boxes.length);
    }
    this.orbit.target = [cx, cy, cz];
    const dx = cam.camPos[0] - cx;
    const dy = cam.camPos[1] - cy;
    const dz = cam.camPos[2] - cz;
    this.orbit.dist = Math.max(1.5, Math.hypot(dx, dy, dz));
    this.orbit.yaw = Math.atan2(dy, dx);
    this.orbit.pitch = Math.asin(Math.max(-0.95, Math.min(0.95, dz / this.orbit.dist)));
    this.orbit.fovDeg = cam.fovYDeg;
  }

  getImageViewportRect() {
    const w = this.overlay.clientWidth;
    const h = this.overlay.clientHeight;
    if (!this.photoCanvas || !w || !h) return { x: 0, y: 0, w, h, scale: 1 };
    const iw = this.photoCanvas.width;
    const ih = this.photoCanvas.height;
    const padX = 24;
    const padTop = 74;
    const padBot = 86;
    const availW = Math.max(200, w - padX * 2);
    const availH = Math.max(200, h - padTop - padBot);
    const scale = Math.min(availW / iw, availH / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    return {
      x: (w - dw) * 0.5,
      y: padTop + (availH - dh) * 0.5,
      w: dw,
      h: dh,
      scale,
    };
  }

  render3D(cam) {
    const gl = this.gl;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = this.glCanvas.clientWidth;
    const h = this.glCanvas.clientHeight;
    if (!w || !h) return;
    const tw = Math.round(w * dpr);
    const th = Math.round(h * dpr);
    if (this.glCanvas.width !== tw || this.glCanvas.height !== th) {
      this.glCanvas.width = tw;
      this.glCanvas.height = th;
    }

    gl.viewport(0, 0, tw, th);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.925, 0.910, 0.878, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (!this.view3D || !cam || !this.photoCanvas) return;

    const { target, yaw, pitch, dist, fovDeg } = this.orbit;
    const cp = Math.cos(pitch);
    const eye = [
      target[0] + dist * cp * Math.cos(yaw),
      target[1] + dist * cp * Math.sin(yaw),
      target[2] + dist * Math.sin(pitch),
    ];

    const view = mat4LookAt(eye, target, [0, 0, 1]);
    const proj = mat4Perspective((fovDeg * Math.PI) / 180, w / h, 0.05, 250.0);
    const viewProj = mat4Mul(proj, view);

    // Transpose 3x3 Rcw for WebGL column-major mat3 upload so uPhotoRcw * rel matches row-major Rcw!
    const R = cam.Rcw;
    const rColMajor = new Float32Array([
      R[0][0], R[1][0], R[2][0],
      R[0][1], R[1][1], R[2][1],
      R[0][2], R[1][2], R[2][2],
    ]);

    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.prog, 'uViewProj'), false, viewProj);
    gl.uniform2f(gl.getUniformLocation(this.prog, 'uImgSize'), cam.width, cam.height);
    gl.uniform3fv(gl.getUniformLocation(this.prog, 'uPhotoCamPos'), new Float32Array(cam.camPos));
    gl.uniformMatrix3fv(gl.getUniformLocation(this.prog, 'uPhotoRcw'), false, rColMajor);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uPhotoFpx'), cam.fPx);
    gl.uniform2f(gl.getUniformLocation(this.prog, 'uPhotoPrincipal'), cam.cx, cam.cy);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'uRenderMode'), this.renderMode);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.photoTex);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'uPhotoTex'), 0);

    gl.bindVertexArray(this.meshVao);
    gl.drawArrays(gl.TRIANGLES, 0, this.triCount);

    // Edge wireframes + Camera Frustum Pyramid
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProg, 'uViewProj'), false, viewProj);

    if (this.showWireOverlay || this.renderMode === 2) {
      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.uniform4f(gl.getUniformLocation(this.lineProg, 'uColor'), 0.0, 0.28, 1.0, this.renderMode === 2 ? 0.92 : 0.55);
      gl.drawArrays(gl.LINES, 0, this.edgeCount);
    }

    if (this.frustumCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.frustumVbo);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.uniform4f(gl.getUniformLocation(this.lineProg, 'uColor'), 0.90, 0.23, 0.10, 0.98);
      gl.drawArrays(gl.LINES, 0, this.frustumCount);
    }
  }

  /**
   * Rectify any 4 corner points on photoCanvas into a crisp perspective-corrected fronto-parallel PNG canvas.
   */
  extractRectifiedTexture(quadPts, aspectRatio = 1.0) {
    if (!this.photoCanvas || quadPts.length !== 4) return null;
    const outW = aspectRatio >= 1 ? 640 : Math.max(200, Math.round(640 * aspectRatio));
    const outH = aspectRatio >= 1 ? Math.max(200, Math.round(640 / aspectRatio)) : 640;

    const dst = [
      { x: 0, y: 0 },
      { x: outW, y: 0 },
      { x: outW, y: outH },
      { x: 0, y: outH },
    ];
    const H = solveHomography4pt(dst, quadPts);

    const sW = this.photoCanvas.width;
    const sH = this.photoCanvas.height;
    const srcData = this.photoCanvas.getContext('2d').getImageData(0, 0, sW, sH).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(outW, outH);
    const dstData = outImg.data;

    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const sp = applyHomography(H, x, y);
        const sx = Math.max(0, Math.min(sW - 1.001, sp.x));
        const sy = Math.max(0, Math.min(sH - 1.001, sp.y));
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        const fx = sx - x0, fy = sy - y0;

        const i00 = (y0 * sW + x0) * 4;
        const i10 = (y0 * sW + (x0 + 1)) * 4;
        const i01 = ((y0 + 1) * sW + x0) * 4;
        const i11 = ((y0 + 1) * sW + (x0 + 1)) * 4;
        const o = (y * outW + x) * 4;

        for (let c = 0; c < 3; c++) {
          const top = srcData[i00 + c] * (1 - fx) + srcData[i10 + c] * fx;
          const bot = srcData[i01 + c] * (1 - fx) + srcData[i11 + c] * fx;
          dstData[o + c] = Math.round(top * (1 - fy) + bot * fy);
        }
        dstData[o + 3] = 255;
      }
    }

    outCtx.putImageData(outImg, 0, 0);
    return outCanvas;
  }
}
