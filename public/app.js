import {
  solveCameraFromScene,
  projectWorldToImage,
  raycastFloorPlane,
  raycastVerticalAtXY,
  boxFromFloorCorners,
} from './core/camera_solver.mjs';
import { boxesToObj, exportBlenderScript, exportCameraJson, exportFloorplanSvg } from './core/exporter.mjs';
import { createStudioScene } from './sim/studio_scenes.js';
import { SpatialViewport } from './render/gl_viewport.js';

const glCanvas = document.getElementById('glCanvas');
const overlayCanvas = document.getElementById('overlayCanvas');
const planCanvas = document.getElementById('planCanvas');
const viewport = new SpatialViewport(glCanvas, overlayCanvas);

const state = {
  mode: 'calibrate', // 'calibrate' | 'measure' | 'build' | 'orbit' | 'texture' | 'export'
  showGuides: true,
  showGrid: true,
  scaleRef: { ax: 0, ay: 0, bx: 0, by: 0, lengthM: 2.04, mode: 'vertical' },
  origin: { x: 640, y: 560 },
  guides: { x: [], y: [], z: [] },
  cam: null,
  boxes: [],
  measurements: [],
  pendingMeasureA: null,
  measureTool: 'ground',
  buildTool: 'extrude', // 'extrude' | 'sofa' | 'desk'
  buildPhase: 'idle',   // 'idle' | 'cornerB' | 'heightZ'
  buildDraft: null,     // { aImg, bImg, boxBase, minX, maxX, minY, maxY, heightZ }
  textureQuad: [],
  textureAspect: 0.92,
  exportFmt: 'svg',
  draggingHandle: null,
  pointerScreen: null,
  orbitDragging: false,
  orbitLast: null,
};

const els = {
  sceneSelect: document.getElementById('sceneSelect'),
  photoUploadInput: document.getElementById('photoUploadInput'),
  telFocal: document.getElementById('telFocal'),
  telFov: document.getElementById('telFov'),
  telHeight: document.getElementById('telHeight'),
  telSolver: document.getElementById('telSolver'),
  toggleGuidesBtn: document.getElementById('toggleGuidesBtn'),
  toggleGridBtn: document.getElementById('toggleGridBtn'),
  scaleMetersInput: document.getElementById('scaleMetersInput'),
  measureStatusLbl: document.getElementById('measureStatusLbl'),
  clearMeasuresBtn: document.getElementById('clearMeasuresBtn'),
  undoBoxBtn: document.getElementById('undoBoxBtn'),
  buildStatusLbl: document.getElementById('buildStatusLbl'),
  snapPhotoViewBtn: document.getElementById('snapPhotoViewBtn'),
  toggleWireBtn: document.getElementById('toggleWireBtn'),
  texAspectInput: document.getElementById('texAspectInput'),
  resetQuadBtn: document.getElementById('resetQuadBtn'),
  textureFloatingCard: document.getElementById('textureFloatingCard'),
  texPreviewImg: document.getElementById('texPreviewImg'),
  texDimsLbl: document.getElementById('texDimsLbl'),
  downloadTexBtn: document.getElementById('downloadTexBtn'),
  exportModal: document.getElementById('exportModal'),
  exportPre: document.getElementById('exportPre'),
  copyExportBtn: document.getElementById('copyExportBtn'),
  dlExportBtn: document.getElementById('dlExportBtn'),
  radarPanel: document.getElementById('radarPanel'),
};

function solveAndSync(rebuildSceneVolumes = false) {
  if (!viewport.photoCanvas) return;
  const w = viewport.photoCanvas.width;
  const h = viewport.photoCanvas.height;

  state.cam = solveCameraFromScene({
    width: w,
    height: h,
    guides: state.guides,
    origin: state.origin,
    scaleRef: state.scaleRef,
  });

  if (rebuildSceneVolumes && state._activeBoxRefs) {
    state.boxes = state._activeBoxRefs
      .map((ref) => boxFromFloorCorners(state.cam, ref.aPx[0], ref.aPx[1], ref.bPx[0], ref.bPx[1], ref.minZ, ref.maxZ, ref.label))
      .filter(Boolean);
    state.measurements = (state._activeMeasureRefs || []).map((m) => {
      const pA = raycastFloorPlane(state.cam, m.aPx[0], m.aPx[1], 0);
      if (!pA) return null;
      const pB = m.kind === 'vertical'
        ? raycastVerticalAtXY(state.cam, pA[0], pA[1], m.bPx[0], m.bPx[1])
        : raycastFloorPlane(state.cam, m.bPx[0], m.bPx[1], 0);
      if (!pB) return null;
      const distM = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
      return { pA, pB, distM, label: m.label };
    }).filter(Boolean);
  }

  viewport.updateGeometry(state.boxes, state.cam);

  els.telFocal.textContent = `${state.cam.focalMm35}mm`;
  els.telFov.textContent = `FOV ${state.cam.fovXDeg}°`;
  els.telHeight.textContent = `H ${state.cam.camHeightM}m`;
  els.telSolver.textContent = state.cam.modeLabel;

  if (state.mode === 'texture') updateRectifiedPreview();
  if (state.mode === 'export') renderExportText();
  drawAll();
}

function loadBuiltInScene(sceneId) {
  const sc = createStudioScene(sceneId);
  viewport.setPhotoSource(sc.canvas);
  state.guides = JSON.parse(JSON.stringify(sc.guides));
  state.origin = { ...sc.origin };
  state.scaleRef = { ...sc.scaleRef };
  state.textureQuad = sc.textureQuad.map((p) => ({ ...p }));
  state._activeBoxRefs = sc.boxRefs;
  state._activeMeasureRefs = sc.measureRefs;

  els.scaleMetersInput.value = String(sc.scaleRef.lengthM);
  document.querySelectorAll('#scaleModeSwitch .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.sm === sc.scaleRef.mode);
  });

  solveAndSync(true);
  viewport.snapOrbitToPhoto(state.cam, state.boxes);
  drawAll();
}

function loadCustomImage(img) {
  viewport.setPhotoSource(img);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;

  state.guides = {
    x: [
      { x1: w * 0.18, y1: h * 0.65, x2: w * 0.48, y2: h * 0.56 },
      { x1: w * 0.18, y1: h * 0.25, x2: w * 0.48, y2: h * 0.36 },
    ],
    y: [
      { x1: w * 0.52, y1: h * 0.56, x2: w * 0.84, y2: h * 0.65 },
      { x1: w * 0.52, y1: h * 0.36, x2: w * 0.84, y2: h * 0.24 },
    ],
    z: [
      { x1: w * 0.5, y1: h * 0.72, x2: w * 0.5, y2: h * 0.24 },
      { x1: w * 0.82, y1: h * 0.78, x2: w * 0.82, y2: h * 0.20 },
    ],
  };
  state.origin = { x: w * 0.5, y: h * 0.72 };
  state.scaleRef = { ax: w * 0.66, ay: h * 0.72, bx: w * 0.66, by: h * 0.34, lengthM: 2.04, mode: 'vertical' };
  state.textureQuad = [
    { x: w * 0.28, y: h * 0.32 },
    { x: w * 0.46, y: h * 0.35 },
    { x: w * 0.46, y: h * 0.54 },
    { x: w * 0.28, y: h * 0.56 },
  ];
  state._activeBoxRefs = null;
  state._activeMeasureRefs = null;
  state.measurements = [];
  solveAndSync(false);

  const floor = boxFromFloorCorners(state.cam, w * 0.15, h * 0.85, w * 0.85, h * 0.48, -0.05, 0, 'Room_Floor');
  state.boxes = floor ? [floor] : [];
  viewport.updateGeometry(state.boxes, state.cam);
  viewport.snapOrbitToPhoto(state.cam, state.boxes);
  drawAll();
}

function imgToScreen(ix, iy) {
  const r = viewport.getImageViewportRect();
  return { x: r.x + ix * r.scale, y: r.y + iy * r.scale };
}

function screenToImg(sx, sy) {
  const r = viewport.getImageViewportRect();
  return { x: (sx - r.x) / r.scale, y: (sy - r.y) / r.scale };
}

function drawWireBoxOnPhoto(ctx, box, strokeCol, fillCol) {
  const x0 = Math.min(box.minX, box.maxX), x1 = Math.max(box.minX, box.maxX);
  const y0 = Math.min(box.minY, box.maxY), y1 = Math.max(box.minY, box.maxY);
  const z0 = box.minZ ?? 0, z1 = box.maxZ ?? 0.8;
  const cornersW = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const pts = cornersW.map((p) => {
    const pr = projectWorldToImage(state.cam, p);
    return pr.behind ? null : imgToScreen(pr.x, pr.y);
  });
  if (pts.some((p) => !p)) return;

  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  // Fill top face lightly
  if (fillCol) {
    ctx.fillStyle = fillCol;
    ctx.beginPath();
    ctx.moveTo(pts[4].x, pts[4].y);
    ctx.lineTo(pts[5].x, pts[5].y);
    ctx.lineTo(pts[6].x, pts[6].y);
    ctx.lineTo(pts[7].x, pts[7].y);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.6;
  for (const [i, j] of edges) {
    ctx.beginPath();
    ctx.moveTo(pts[i].x, pts[i].y);
    ctx.lineTo(pts[j].x, pts[j].y);
    ctx.stroke();
  }
}

function drawPlanRadar() {
  if (!state.cam) return;
  const parent = planCanvas.parentElement;
  if (!parent) return;
  const w = parent.clientWidth, h = parent.clientHeight;
  if (w < 20 || h < 20) return;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  if (planCanvas.width !== Math.round(w * dpr) || planCanvas.height !== Math.round(h * dpr)) {
    planCanvas.width = Math.round(w * dpr);
    planCanvas.height = Math.round(h * dpr);
  }
  const ctx = planCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const ptsX = [state.cam.camPos[0]];
  const ptsY = [state.cam.camPos[1]];
  state.boxes.forEach((b) => { ptsX.push(b.minX, b.maxX); ptsY.push(b.minY, b.maxY); });
  const minX = Math.min(...ptsX) - 0.8, maxX = Math.max(...ptsX) + 0.8;
  const minY = Math.min(...ptsY) - 0.8, maxY = Math.max(...ptsY) + 0.8;
  const spanX = Math.max(2, maxX - minX), spanY = Math.max(2, maxY - minY);
  const scale = Math.min((w - 20) / spanX, (h - 20) / spanY);
  const offX = (w - spanX * scale) * 0.5;
  const offY = (h - spanY * scale) * 0.5;

  const px = (x) => offX + (x - minX) * scale;
  const py = (y) => h - offY - (y - minY) * scale;

  // 1m grid
  ctx.strokeStyle = 'rgba(21,21,19,0.08)';
  ctx.lineWidth = 1;
  for (let gx = Math.floor(minX); gx <= Math.ceil(maxX); gx++) {
    ctx.beginPath(); ctx.moveTo(px(gx), 0); ctx.lineTo(px(gx), h); ctx.stroke();
  }
  for (let gy = Math.floor(minY); gy <= Math.ceil(maxY); gy++) {
    ctx.beginPath(); ctx.moveTo(0, py(gy)); ctx.lineTo(w, py(gy)); ctx.stroke();
  }

  // Footprints
  for (const b of state.boxes) {
    const x = Math.min(px(b.minX), px(b.maxX));
    const y = Math.min(py(b.minY), py(b.maxY));
    const bw = Math.abs(px(b.maxX) - px(b.minX));
    const bh = Math.abs(py(b.maxY) - py(b.minY));
    const isFloor = (b.label || '').toLowerCase().includes('floor') || (b.label || '').toLowerCase().includes('plaza');
    ctx.fillStyle = isFloor ? 'rgba(21,21,19,0.04)' : 'rgba(0,71,255,0.16)';
    ctx.strokeStyle = isFloor ? 'rgba(21,21,19,0.38)' : '#0047ff';
    ctx.lineWidth = isFloor ? 1 : 1.5;
    ctx.fillRect(x, y, bw, bh);
    ctx.strokeRect(x, y, bw, bh);
  }

  // Photo Camera Cone (Vermilion)
  const cx = state.cam.camPos[0], cy = state.cam.camPos[1];
  const fwd = [state.cam.Rwc[0][2], state.cam.Rwc[1][2]];
  const right = [state.cam.Rwc[0][0], state.cam.Rwc[1][0]];
  const tanHalf = (state.cam.width * 0.5) / state.cam.fPx;
  const clen = 2.2;
  ctx.fillStyle = 'rgba(230, 59, 25, 0.14)';
  ctx.strokeStyle = '#e63b19';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(px(cx), py(cy));
  ctx.lineTo(px(cx + (fwd[0] - right[0] * tanHalf) * clen), py(cy + (fwd[1] - right[1] * tanHalf) * clen));
  ctx.lineTo(px(cx + (fwd[0] + right[0] * tanHalf) * clen), py(cy + (fwd[1] + right[1] * tanHalf) * clen));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#e63b19';
  ctx.beginPath();
  ctx.arc(px(cx), py(cy), 3.6, 0, Math.PI * 2);
  ctx.fill();

  // Live 3D Orbit Eye Pin (Cobalt) when orbiting
  if (viewport.view3D) {
    const o = viewport.orbit;
    const ox = o.target[0] + o.dist * Math.cos(o.pitch) * Math.cos(o.yaw);
    const oy = o.target[1] + o.dist * Math.cos(o.pitch) * Math.sin(o.yaw);
    ctx.strokeStyle = '#0047ff';
    ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(px(ox), py(oy)); ctx.lineTo(px(o.target[0]), py(o.target[1])); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#0047ff';
    ctx.beginPath(); ctx.arc(px(ox), py(oy), 3.5, 0, Math.PI * 2); ctx.fill();
  }
}

function drawOverlay() {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = overlayCanvas.clientWidth;
  const h = overlayCanvas.clientHeight;
  if (!w || !h) return;
  const tw = Math.round(w * dpr);
  const th = Math.round(h * dpr);
  if (overlayCanvas.width !== tw || overlayCanvas.height !== th) {
    overlayCanvas.width = tw;
    overlayCanvas.height = th;
  }

  const ctx = overlayCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  if (viewport.view3D || !viewport.photoCanvas) {
    overlayCanvas.style.cursor = state.orbitDragging ? 'grabbing' : 'grab';
    return;
  }
  overlayCanvas.style.cursor = state.draggingHandle ? 'none' : 'crosshair';

  const r = viewport.getImageViewportRect();
  ctx.save();
  ctx.shadowColor = 'rgba(20, 18, 12, 0.24)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 10;
  ctx.drawImage(viewport.photoCanvas, r.x, r.y, r.w, r.h);
  ctx.restore();
  ctx.strokeStyle = 'rgba(21, 21, 19, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(r.x, r.y, r.w, r.h);

  // Metric 1m Floor Grid + Horizon Line projected onto photo
  if (state.showGrid && state.cam) {
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();

    // Solved horizon line across horizontal vanishing rays
    if (state.cam.vx?.finite && state.cam.vy?.finite) {
      const p1 = imgToScreen(state.cam.vx.x, state.cam.vx.y);
      const p2 = imgToScreen(state.cam.vy.x, state.cam.vy.y);
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      ctx.strokeStyle = 'rgba(0, 71, 255, 0.35)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p1.x - dx * 2, p1.y - dy * 2);
      ctx.lineTo(p1.x + dx * 3, p1.y + dy * 3);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = 'rgba(10, 123, 92, 0.38)';
    ctx.lineWidth = 1;
    const drawWorldSeg = (pA, pB) => {
      const a = projectWorldToImage(state.cam, pA);
      const b = projectWorldToImage(state.cam, pB);
      if (a.behind || b.behind) return;
      const sa = imgToScreen(a.x, a.y);
      const sb = imgToScreen(b.x, b.y);
      ctx.beginPath(); ctx.moveTo(sa.x, sa.y); ctx.lineTo(sb.x, sb.y); ctx.stroke();
    };
    for (let i = -3; i <= 7; i += 1) {
      drawWorldSeg([i, -3, 0], [i, 8, 0]);
      drawWorldSeg([-3, i, 0], [7, i, 0]);
    }
    ctx.restore();
  }

  // Push / Pull 3D Volume Previews on Photo
  if (state.mode === 'build' && state.cam) {
    for (const b of state.boxes) {
      if ((b.label || '').toLowerCase().includes('floor')) continue;
      drawWireBoxOnPhoto(ctx, b, 'rgba(0, 71, 255, 0.65)', 'rgba(0, 71, 255, 0.08)');
    }
    if (state.buildDraft) {
      const d = state.buildDraft;
      const liveBox = {
        minX: d.minX,
        maxX: d.maxX,
        minY: d.minY,
        maxY: d.maxY,
        minZ: 0,
        maxZ: d.heightZ ?? 0.02,
      };
      drawWireBoxOnPhoto(ctx, liveBox, '#e63b19', 'rgba(230, 59, 25, 0.14)');
      const topCtr = projectWorldToImage(state.cam, [(d.minX + d.maxX) * 0.5, (d.minY + d.maxY) * 0.5, d.heightZ ?? 0.02]);
      if (!topCtr.behind) {
        const sc = imgToScreen(topCtr.x, topCtr.y);
        ctx.fillStyle = '#151513';
        ctx.beginPath();
        ctx.roundRect(sc.x - 66, sc.y - 13, 132, 26, 6);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '500 11px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `${Math.abs(d.maxX - d.minX).toFixed(2)}×${Math.abs(d.maxY - d.minY).toFixed(2)}×${(d.heightZ ?? 0).toFixed(2)}m`,
          sc.x,
          sc.y
        );
      }
    }
  }

  // Calibrate mode: Vermilion X, Sage Y, Cobalt Z Vanishing Guides
  if (state.mode === 'calibrate' && state.showGuides) {
    const drawAxisSegs = (segs, col) => {
      for (const s of segs) {
        const p1 = imgToScreen(s.x1, s.y1);
        const p2 = imgToScreen(s.x2, s.y2);
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();

        for (const pt of [p1, p2]) {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.stroke();
        }
      }
    };
    drawAxisSegs(state.guides.x, '#e63b19');
    drawAxisSegs(state.guides.y, '#0a7b5c');
    drawAxisSegs(state.guides.z, '#0047ff');

    const ra = imgToScreen(state.scaleRef.ax, state.scaleRef.ay);
    const rb = imgToScreen(state.scaleRef.bx, state.scaleRef.by);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(ra.x, ra.y); ctx.lineTo(rb.x, rb.y); ctx.stroke();
    for (const pt of [ra, rb]) {
      ctx.fillStyle = '#d97706'; ctx.beginPath(); ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2); ctx.fill();
    }
    const mx = (ra.x + rb.x) * 0.5, my = (ra.y + rb.y) * 0.5;
    ctx.fillStyle = '#151513';
    ctx.beginPath(); ctx.roundRect(mx - 34, my - 11, 68, 22, 6); ctx.fill();
    ctx.fillStyle = '#fef3c7';
    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${state.scaleRef.lengthM.toFixed(2)}m`, mx, my);

    const op = imgToScreen(state.origin.x, state.origin.y);
    ctx.fillStyle = '#151513';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(op.x, op.y, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  // Metric Dimensions Overlay
  if ((state.mode === 'measure' || state.mode === 'calibrate') && state.cam) {
    for (const m of state.measurements) {
      const pA = projectWorldToImage(state.cam, m.pA);
      const pB = projectWorldToImage(state.cam, m.pB);
      if (pA.behind || pB.behind) continue;
      const a = imgToScreen(pA.x, pA.y), b = imgToScreen(pB.x, pB.y);
      ctx.strokeStyle = '#0047ff'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      for (const pt of [a, b]) { ctx.fillStyle = '#0047ff'; ctx.beginPath(); ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2); ctx.fill(); }

      const cx = (a.x + b.x) * 0.5, cy = (a.y + b.y) * 0.5;
      ctx.fillStyle = '#151513';
      ctx.beginPath(); ctx.roundRect(cx - 38, cy - 12, 76, 24, 6); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '500 11.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(`${m.distM.toFixed(2)} m`, cx, cy);
    }

    if (state.pendingMeasureA && state.pointerScreen) {
      const pA = projectWorldToImage(state.cam, state.pendingMeasureA);
      if (!pA.behind) {
        const a = imgToScreen(pA.x, pA.y);
        ctx.setLineDash([4, 4]); ctx.strokeStyle = '#0047ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(state.pointerScreen.x, state.pointerScreen.y); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // 4-Corner Texture Un-warp Quad
  if (state.mode === 'texture' && state.textureQuad.length === 4) {
    const pts = state.textureQuad.map((p) => imgToScreen(p.x, p.y));
    ctx.fillStyle = 'rgba(0, 71, 255, 0.14)';
    ctx.strokeStyle = '#0047ff'; ctx.lineWidth = 2.2;
    ctx.beginPath();
    pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath(); ctx.fill(); ctx.stroke();

    pts.forEach((p, idx) => {
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#0047ff'; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.fillStyle = '#151513'; ctx.font = '600 10.5px "Space Grotesk", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), p.x, p.y);
    });
  }

  // 4x Sub-Pixel Precision Optical Loupe on Drag
  if (state.draggingHandle && state.pointerScreen) {
    const lx = state.pointerScreen.x, ly = state.pointerScreen.y;
    const imgPt = screenToImg(lx, ly);
    const lR = 54, srcHalf = 16;
    ctx.save();
    ctx.beginPath(); ctx.arc(lx, ly - 76, lR, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#f0ede6';
    ctx.fillRect(lx - lR, ly - 76 - lR, lR * 2, lR * 2);
    ctx.drawImage(viewport.photoCanvas, imgPt.x - srcHalf, imgPt.y - srcHalf, srcHalf * 2, srcHalf * 2, lx - lR, ly - 76 - lR, lR * 2, lR * 2);
    ctx.restore();
    ctx.strokeStyle = '#151513'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(lx, ly - 76, lR, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#0047ff'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(lx - 14, ly - 76); ctx.lineTo(lx + 14, ly - 76); ctx.moveTo(lx, ly - 90); ctx.lineTo(lx, ly - 62); ctx.stroke();
  }
}

function drawAll() {
  viewport.render3D(state.cam);
  drawOverlay();
  drawPlanRadar();
}

function updateRectifiedPreview() {
  const out = viewport.extractRectifiedTexture(state.textureQuad, state.textureAspect);
  if (!out) return;
  els.texPreviewImg.src = out.toDataURL('image/png');
  els.texDimsLbl.textContent = `${out.width} × ${out.height} px`;
  state._lastRectified = out;
}

function renderExportText() {
  if (!state.cam) return;
  if (state.exportFmt === 'svg') {
    els.exportPre.textContent = exportFloorplanSvg(state.cam, state.boxes, state.measurements);
  } else if (state.exportFmt === 'obj') {
    els.exportPre.textContent = boxesToObj(state.boxes, state.measurements);
  } else if (state.exportFmt === 'json') {
    els.exportPre.textContent = exportCameraJson(state.cam, state.boxes, state.measurements);
  } else {
    els.exportPre.textContent = exportBlenderScript(state.cam, state.boxes);
  }
}

function switchMode(newMode) {
  state.mode = newMode;
  state.pendingMeasureA = null;
  state.buildPhase = 'idle';
  state.buildDraft = null;
  document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === newMode));

  viewport.view3D = newMode === 'orbit';
  document.getElementById('dockCalibrate').classList.toggle('hidden', newMode !== 'calibrate');
  document.getElementById('dockMeasure').classList.toggle('hidden', newMode !== 'measure');
  document.getElementById('dockBuild').classList.toggle('hidden', newMode !== 'build');
  document.getElementById('dockOrbit').classList.toggle('hidden', newMode !== 'orbit');
  document.getElementById('dockTexture').classList.toggle('hidden', newMode !== 'texture');

  els.radarPanel.classList.toggle('hidden', newMode === 'texture' || newMode === 'export');
  els.textureFloatingCard.classList.toggle('hidden', newMode !== 'texture');
  els.exportModal.classList.toggle('hidden', newMode !== 'export');

  if (newMode === 'texture') updateRectifiedPreview();
  if (newMode === 'export') renderExportText();
  drawAll();
}

document.querySelectorAll('.mode-tab').forEach((b) => b.addEventListener('click', () => switchMode(b.dataset.mode)));

// Upload, scenes & clipboard paste
els.sceneSelect.addEventListener('change', (ev) => loadBuiltInScene(ev.target.value));
const loadImageFile = (file) => {
  if (!file) return;
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => { URL.revokeObjectURL(url); loadCustomImage(img); };
  img.src = url;
};
els.photoUploadInput.addEventListener('change', (ev) => { loadImageFile(ev.target.files?.[0]); ev.target.value = ''; });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); loadImageFile(e.dataTransfer?.files?.[0]); });
window.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
  if (item) loadImageFile(item.getAsFile());
});

// Dock controls
els.toggleGuidesBtn.addEventListener('click', () => { state.showGuides = !state.showGuides; els.toggleGuidesBtn.classList.toggle('active', state.showGuides); drawAll(); });
els.toggleGridBtn.addEventListener('click', () => { state.showGrid = !state.showGrid; els.toggleGridBtn.classList.toggle('active', state.showGrid); drawAll(); });
els.scaleMetersInput.addEventListener('input', () => { const v = Number(els.scaleMetersInput.value); if (v > 0) { state.scaleRef.lengthM = v; solveAndSync(true); } });
document.querySelectorAll('#scaleModeSwitch .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#scaleModeSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.scaleRef.mode = btn.dataset.sm;
    solveAndSync(true);
  });
});

document.querySelectorAll('#measureToolSwitch .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#measureToolSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.measureTool = btn.dataset.mt;
    state.pendingMeasureA = null;
  });
});
els.clearMeasuresBtn.addEventListener('click', () => { state.measurements = []; state.pendingMeasureA = null; els.measureStatusLbl.textContent = 'Cleared'; drawAll(); });

// Push / Pull 3D Box Builder & Furniture Fit Controls
document.querySelectorAll('#buildToolSwitch .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#buildToolSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.buildTool = btn.dataset.bt;
    state.buildPhase = 'idle';
    state.buildDraft = null;
    els.buildStatusLbl.textContent = state.buildTool === 'extrude'
      ? 'Click 2 floor corners, then pull mouse UP to set Z height'
      : `Click floor location on photo to drop scaled ${state.buildTool.toUpperCase()} for fit test`;
    drawAll();
  });
});
els.undoBoxBtn.addEventListener('click', () => {
  if (state.boxes.length > 1) {
    state.boxes.pop();
    viewport.updateGeometry(state.boxes, state.cam);
    drawAll();
  }
});

// Orbit controls
document.querySelectorAll('#shaderModeSwitch .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#shaderModeSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    viewport.renderMode = Number(btn.dataset.rm);
    drawAll();
  });
});
els.snapPhotoViewBtn.addEventListener('click', () => { viewport.snapOrbitToPhoto(state.cam, state.boxes); drawAll(); });
els.toggleWireBtn.addEventListener('click', () => { viewport.showWireOverlay = !viewport.showWireOverlay; els.toggleWireBtn.classList.toggle('active', viewport.showWireOverlay); drawAll(); });

// Texture & Export
els.texAspectInput.addEventListener('input', () => { const v = Number(els.texAspectInput.value); if (v >= 0.2 && v <= 5) { state.textureAspect = v; updateRectifiedPreview(); } });
els.resetQuadBtn.addEventListener('click', () => { const sc = createStudioScene(els.sceneSelect.value); state.textureQuad = sc.textureQuad.map((p) => ({ ...p })); updateRectifiedPreview(); drawAll(); });
els.downloadTexBtn.addEventListener('click', () => {
  if (!state._lastRectified) return;
  const a = document.createElement('a'); a.href = state._lastRectified.toDataURL('image/png'); a.download = `vantage-rectified-${Date.now()}.png`; a.click();
});
document.querySelectorAll('#exportTabBar .exp-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#exportTabBar .exp-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.exportFmt = btn.dataset.exp;
    renderExportText();
  });
});
els.copyExportBtn.addEventListener('click', () => { navigator.clipboard?.writeText(els.exportPre.textContent); els.copyExportBtn.textContent = 'Copied'; setTimeout(() => { els.copyExportBtn.textContent = 'Copy'; }, 1000); });
els.dlExportBtn.addEventListener('click', () => {
  const ext = state.exportFmt === 'svg' ? 'svg' : state.exportFmt === 'obj' ? 'obj' : state.exportFmt === 'json' ? 'json' : 'py';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([els.exportPre.textContent], { type: 'text/plain;charset=utf-8' })); a.download = `vantage-scene.${ext}`; a.click();
});

// Interactive pointer orchestration
overlayCanvas.addEventListener('pointerdown', (ev) => {
  const rect = overlayCanvas.getBoundingClientRect();
  const sx = ev.clientX - rect.left;
  const sy = ev.clientY - rect.top;

  if (viewport.view3D) {
    state.orbitDragging = true;
    state.orbitLast = { x: sx, y: sy };
    overlayCanvas.setPointerCapture(ev.pointerId);
    return;
  }

  if (state.mode === 'calibrate') {
    const hitDist = (ix, iy) => { const sp = imgToScreen(ix, iy); return Math.hypot(sp.x - sx, sp.y - sy); };
    if (hitDist(state.origin.x, state.origin.y) < 14) state.draggingHandle = { type: 'origin' };
    else if (hitDist(state.scaleRef.ax, state.scaleRef.ay) < 14) state.draggingHandle = { type: 'scale', end: 'a' };
    else if (hitDist(state.scaleRef.bx, state.scaleRef.by) < 14) state.draggingHandle = { type: 'scale', end: 'b' };
    else {
      for (const axis of ['x', 'y', 'z']) {
        state.guides[axis].forEach((s, idx) => {
          if (hitDist(s.x1, s.y1) < 14) state.draggingHandle = { type: 'guide', axis, idx, end: 1 };
          if (hitDist(s.x2, s.y2) < 14) state.draggingHandle = { type: 'guide', axis, idx, end: 2 };
        });
      }
    }
    if (state.draggingHandle) { overlayCanvas.setPointerCapture(ev.pointerId); state.pointerScreen = { x: sx, y: sy }; drawAll(); }
  } else if (state.mode === 'measure' && state.cam) {
    const ip = screenToImg(sx, sy);
    if (!state.pendingMeasureA) {
      const pA = raycastFloorPlane(state.cam, ip.x, ip.y, 0);
      if (pA) { state.pendingMeasureA = pA; els.measureStatusLbl.textContent = 'Base pinned — click point B'; }
    } else {
      const pA = state.pendingMeasureA;
      const pB = state.measureTool === 'vertical'
        ? raycastVerticalAtXY(state.cam, pA[0], pA[1], ip.x, ip.y)
        : raycastFloorPlane(state.cam, ip.x, ip.y, 0);
      if (pB) {
        const distM = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
        state.measurements.push({ pA, pB, distM });
        els.measureStatusLbl.textContent = `Measured: ${distM.toFixed(2)} m`;
      }
      state.pendingMeasureA = null;
      drawAll();
    }
  } else if (state.mode === 'build' && state.cam) {
    const ip = screenToImg(sx, sy);
    if (state.buildTool === 'sofa' || state.buildTool === 'desk') {
      const center = raycastFloorPlane(state.cam, ip.x, ip.y, 0);
      if (!center) return;
      const wM = state.buildTool === 'sofa' ? 2.20 : 1.60;
      const dM = state.buildTool === 'sofa' ? 0.95 : 0.80;
      const hM = state.buildTool === 'sofa' ? 0.82 : 0.75;
      state.boxes.push({
        id: `fit-${Date.now()}`,
        label: state.buildTool === 'sofa' ? 'Sofa_Fit_Check' : 'Desk_Fit_Check',
        minX: center[0] - wM * 0.5,
        maxX: center[0] + wM * 0.5,
        minY: center[1] - dM * 0.5,
        maxY: center[1] + dM * 0.5,
        minZ: 0,
        maxZ: hM,
      });
      viewport.updateGeometry(state.boxes, state.cam);
      els.buildStatusLbl.textContent = `Dropped ${wM}×${dM}×${hM}m ${state.buildTool} onto floor`;
      drawAll();
      return;
    }

    // 3-Click SketchUp Push / Pull 3D Box inside photograph
    if (state.buildPhase === 'idle') {
      const pA = raycastFloorPlane(state.cam, ip.x, ip.y, 0);
      if (!pA) return;
      state.buildPhase = 'cornerB';
      state.buildDraft = { ax: pA[0], ay: pA[1], minX: pA[0], maxX: pA[0], minY: pA[1], maxY: pA[1], heightZ: 0.02 };
      els.buildStatusLbl.textContent = 'Move diagonally & click 2nd floor corner';
    } else if (state.buildPhase === 'cornerB') {
      const pB = raycastFloorPlane(state.cam, ip.x, ip.y, 0);
      if (!pB) return;
      state.buildDraft.minX = Math.min(state.buildDraft.ax, pB[0]);
      state.buildDraft.maxX = Math.max(state.buildDraft.ax, pB[0]);
      state.buildDraft.minY = Math.min(state.buildDraft.ay, pB[1]);
      state.buildDraft.maxY = Math.max(state.buildDraft.ay, pB[1]);
      state.buildDraft.anchorX = pB[0];
      state.buildDraft.anchorY = pB[1];
      state.buildPhase = 'heightZ';
      els.buildStatusLbl.textContent = 'Pull mouse UP/DOWN to extrude height, click to lock volume';
    } else if (state.buildPhase === 'heightZ') {
      const d = state.buildDraft;
      state.boxes.push({
        id: `ext-${Date.now()}`,
        label: `Extruded_${state.boxes.length + 1}`,
        minX: d.minX,
        maxX: d.maxX,
        minY: d.minY,
        maxY: d.maxY,
        minZ: 0,
        maxZ: Math.max(0.1, d.heightZ),
      });
      viewport.updateGeometry(state.boxes, state.cam);
      els.buildStatusLbl.textContent = `Created 3D volume (${(d.maxX - d.minX).toFixed(2)}×${(d.maxY - d.minY).toFixed(2)}×${d.heightZ.toFixed(2)}m)`;
      state.buildPhase = 'idle';
      state.buildDraft = null;
    }
    drawAll();
  } else if (state.mode === 'texture') {
    for (let i = 0; i < state.textureQuad.length; i++) {
      const sp = imgToScreen(state.textureQuad[i].x, state.textureQuad[i].y);
      if (Math.hypot(sp.x - sx, sp.y - sy) < 16) {
        state.draggingHandle = { type: 'quad', idx: i };
        overlayCanvas.setPointerCapture(ev.pointerId);
        state.pointerScreen = { x: sx, y: sy };
        drawAll();
        return;
      }
    }
  }
});

overlayCanvas.addEventListener('pointermove', (ev) => {
  const rect = overlayCanvas.getBoundingClientRect();
  const sx = ev.clientX - rect.left;
  const sy = ev.clientY - rect.top;
  state.pointerScreen = { x: sx, y: sy };

  if (state.orbitDragging && state.orbitLast) {
    const dx = sx - state.orbitLast.x;
    const dy = sy - state.orbitLast.y;
    state.orbitLast = { x: sx, y: sy };
    if (ev.shiftKey || ev.buttons === 2) {
      const panScale = viewport.orbit.dist * 0.0018;
      viewport.orbit.target[0] -= dx * panScale * (-Math.sin(viewport.orbit.yaw));
      viewport.orbit.target[1] -= dx * panScale * Math.cos(viewport.orbit.yaw);
      viewport.orbit.target[2] += dy * panScale;
    } else {
      viewport.orbit.yaw -= dx * 0.0065;
      viewport.orbit.pitch = Math.max(-1.42, Math.min(1.42, viewport.orbit.pitch + dy * 0.0065));
    }
    drawAll();
    return;
  }

  if (state.draggingHandle) {
    const ip = screenToImg(sx, sy);
    const h = state.draggingHandle;
    if (h.type === 'origin') { state.origin = { x: ip.x, y: ip.y }; solveAndSync(false); }
    else if (h.type === 'scale') {
      if (h.end === 'a') { state.scaleRef.ax = ip.x; state.scaleRef.ay = ip.y; }
      else { state.scaleRef.bx = ip.x; state.scaleRef.by = ip.y; }
      solveAndSync(false);
    } else if (h.type === 'guide') {
      const seg = state.guides[h.axis][h.idx];
      if (h.end === 1) { seg.x1 = ip.x; seg.y1 = ip.y; }
      else { seg.x2 = ip.x; seg.y2 = ip.y; }
      solveAndSync(false);
    } else if (h.type === 'quad') {
      state.textureQuad[h.idx] = { x: ip.x, y: ip.y };
      updateRectifiedPreview();
      drawAll();
    }
  } else if (state.mode === 'build' && state.buildDraft && state.cam) {
    const ip = screenToImg(sx, sy);
    if (state.buildPhase === 'cornerB') {
      const pB = raycastFloorPlane(state.cam, ip.x, ip.y, 0);
      if (pB) {
        state.buildDraft.minX = Math.min(state.buildDraft.ax, pB[0]);
        state.buildDraft.maxX = Math.max(state.buildDraft.ax, pB[0]);
        state.buildDraft.minY = Math.min(state.buildDraft.ay, pB[1]);
        state.buildDraft.maxY = Math.max(state.buildDraft.ay, pB[1]);
      }
      drawAll();
    } else if (state.buildPhase === 'heightZ') {
      const zPt = raycastVerticalAtXY(state.cam, state.buildDraft.anchorX, state.buildDraft.anchorY, ip.x, ip.y);
      if (zPt) state.buildDraft.heightZ = Math.max(0.1, Math.min(8.0, zPt[2]));
      drawAll();
    }
  } else if (state.mode === 'measure' && state.pendingMeasureA) {
    drawAll();
  }
});

const stopDrag = () => {
  state.draggingHandle = null;
  state.orbitDragging = false;
  drawAll();
};
overlayCanvas.addEventListener('pointerup', stopDrag);
overlayCanvas.addEventListener('pointercancel', stopDrag);
overlayCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

overlayCanvas.addEventListener('wheel', (ev) => {
  if (!viewport.view3D) return;
  ev.preventDefault();
  viewport.orbit.dist = Math.max(1.0, Math.min(45, viewport.orbit.dist * Math.exp(ev.deltaY * 0.0012)));
  drawAll();
}, { passive: false });

window.addEventListener('resize', drawAll);
loadBuiltInScene('loft');
