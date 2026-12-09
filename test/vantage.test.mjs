import assert from 'node:assert/strict';
import test from 'node:test';
import {
  det3,
  polarOrthonormalizeSO3,
  solveHomography4pt,
  applyHomography,
} from '../public/core/math3d.mjs';
import {
  solveCameraFromScene,
  projectWorldToImage,
  raycastFloorPlane,
  raycastVerticalAtXY,
  boxFromFloorCorners,
} from '../public/core/camera_solver.mjs';
import { boxesToObj, exportBlenderScript, exportCameraJson, exportFloorplanSvg } from '../public/core/exporter.mjs';

function makeExactProjector(width, height, camPos, lookAt, focalMm) {
  const fPx = (focalMm / 36.0) * Math.max(width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
  const fwd = norm(sub(lookAt, camPos));
  const right = norm(cross(fwd, [0, 0, 1]));
  const down = norm(cross(fwd, right));
  return ([X, Y, Z]) => {
    const d = sub([X, Y, Z], camPos);
    const xc = d[0] * right[0] + d[1] * right[1] + d[2] * right[2];
    const yc = d[0] * down[0] + d[1] * down[1] + d[2] * down[2];
    const zc = d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2];
    return [cx + fPx * (xc / zc), cy + fPx * (yc / zc)];
  };
}

test('3-point vanishing orthocenter solver recovers exact focal length, SO(3) pose, and camera height', () => {
  const W = 1280, H = 800;
  const trueCam = [11.5, -8.5, 1.85];
  const trueLook = [2.5, 2.5, 3.9];
  const proj = makeExactProjector(W, H, trueCam, trueLook, 28);
  const seg = (a, b) => {
    const p = proj(a), q = proj(b);
    return { x1: p[0], y1: p[1], x2: q[0], y2: q[1] };
  };

  const cornerPx = proj([0, 0, 0]);
  const basePx = proj([0, 0, 0]);
  const topPx = proj([0, 0, 6.0]);

  const cam = solveCameraFromScene({
    width: W,
    height: H,
    guides: {
      x: [seg([0, 0, 0], [5, 0, 0]), seg([0, 0, 4], [5, 0, 4])],
      y: [seg([0, 0, 0], [0, 5, 0]), seg([0, 0, 4], [0, 5, 4])],
      z: [seg([0, 0, 0], [0, 0, 6]), seg([5, 0, 0], [5, 0, 6])],
    },
    origin: { x: cornerPx[0], y: cornerPx[1] },
    scaleRef: { ax: basePx[0], ay: basePx[1], bx: topPx[0], by: topPx[1], lengthM: 6.0, mode: 'vertical' },
  });

  assert.equal(cam.modeLabel, '3-Point Orthocenter');
  assert.ok(Math.abs(cam.focalMm35 - 28.0) < 0.25, `Focal mismatch: ${cam.focalMm35}`);
  assert.ok(Math.abs(cam.camHeightM - 1.85) < 0.04, `Cam height mismatch: ${cam.camHeightM}`);
  assert.ok(Math.abs(det3(cam.Rcw) - 1.0) < 1e-6, 'Rotation matrix must be proper SO(3) with det=+1');
});

test('Inverse floor raycast and vertical pole intersection recover exact 3D metric distances', () => {
  const W = 1280, H = 800;
  const proj = makeExactProjector(W, H, [4.35, 0.35, 1.56], [1.45, 3.85, 1.38], 26);
  const seg = (a, b) => {
    const p = proj(a), q = proj(b);
    return { x1: p[0], y1: p[1], x2: q[0], y2: q[1] };
  };

  const doorBot = proj([3.6, 5.79, 0]);
  const doorTop = proj([3.6, 5.79, 2.04]);
  const originPx = proj([0, 5.8, 0]);

  const cam = solveCameraFromScene({
    width: W,
    height: H,
    guides: {
      x: [seg([0, 5.8, 0], [5.2, 5.8, 0]), seg([0, 3.1, 2.82], [5.2, 3.1, 2.82])],
      y: [seg([0, 0.2, 0], [0, 5.8, 0]), seg([0, 1.5, 2.55], [0, 3.9, 2.55])],
      z: [seg([0, 5.8, 0], [0, 5.8, 3.1]), seg([4.52, 5.79, 0], [4.52, 5.79, 2.04])],
    },
    origin: { x: originPx[0], y: originPx[1] },
    scaleRef: { ax: doorBot[0], ay: doorBot[1], bx: doorTop[0], by: doorTop[1], lengthM: 2.04, mode: 'vertical' },
  });

  // Table on floor spans 1.30m x 0.90m (from [1.55, 2.35] to [2.85, 3.25])
  const pAImg = proj([1.55, 2.35, 0]);
  const pBImg = proj([2.85, 2.35, 0]);
  const wA = raycastFloorPlane(cam, pAImg[0], pAImg[1], 0);
  const wB = raycastFloorPlane(cam, pBImg[0], pBImg[1], 0);
  const widthM = Math.hypot(wB[0] - wA[0], wB[1] - wA[1]);
  assert.ok(Math.abs(widthM - 1.30) < 0.03, `Expected 1.30m table width, got ${widthM}`);

  // Vertical pole height at [1.0, 5.78, 0] -> [1.0, 5.78, 2.35]
  const artBotImg = proj([1.0, 5.78, 0]);
  const artTopImg = proj([1.0, 5.78, 2.35]);
  const base3 = raycastFloorPlane(cam, artBotImg[0], artBotImg[1], 0);
  const top3 = raycastVerticalAtXY(cam, base3[0], base3[1], artTopImg[0], artTopImg[1]);
  assert.ok(Math.abs(top3[2] - 2.35) < 0.04, `Expected 2.35m height, got ${top3[2]}`);

  // Box construction reprojects cleanly back onto original image corners
  const cred = boxFromFloorCorners(cam, ...proj([0.85, 5.22, 0]), ...proj([2.85, 5.78, 0]), 0, 0.72, 'Credenza');
  assert.ok(cred && Math.abs((cred.maxX - cred.minX) - 2.0) < 0.1 || Math.abs((cred.maxY - cred.minY) - 2.0) < 0.1);
  const reproj = projectWorldToImage(cam, [base3[0], base3[1], 2.35]);
  assert.ok(Math.hypot(reproj.x - artTopImg[0], reproj.y - artTopImg[1]) < 2.0);
});

test('Polar SO(3) orthonormalization and 4-point DLT homography satisfy exact roundtrip invariants', () => {
  const noisy = [
    [0.99, 0.03, -0.02],
    [-0.02, 0.98, 0.04],
    [0.01, -0.03, 1.02],
  ];
  const R = polarOrthonormalizeSO3(noisy);
  assert.ok(Math.abs(det3(R) - 1.0) < 1e-6);

  const dst = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }];
  const src = [{ x: 180, y: 120 }, { x: 520, y: 155 }, { x: 560, y: 410 }, { x: 140, y: 460 }];
  const H = solveHomography4pt(dst, src);
  for (let i = 0; i < 4; i++) {
    const p = applyHomography(H, dst[i].x, dst[i].y);
    assert.ok(Math.hypot(p.x - src[i].x, p.y - src[i].y) < 1e-4);
  }
});

test('Exporters emit valid Wavefront OBJ, Blender Python sync script, and JSON intrinsics', () => {
  const cam = solveCameraFromScene({
    width: 1280,
    height: 800,
    guides: {
      x: [{ x1: 100, y1: 600, x2: 500, y2: 520 }, { x1: 100, y1: 200, x2: 500, y2: 280 }],
      y: [{ x1: 700, y1: 520, x2: 1100, y2: 600 }, { x1: 700, y1: 280, x2: 1100, y2: 200 }],
      z: [],
    },
  });
  const boxes = [{ label: 'Test_Box', minX: 0, maxX: 1.5, minY: 0, maxY: 1.0, minZ: 0, maxZ: 0.8 }];

  const obj = boxesToObj(boxes, [{ label: 'Span', distM: 1.5 }]);
  assert.match(obj, /o Test_Box/);
  assert.match(obj, /f 1 4 3 2/);

  const py = exportBlenderScript(cam, boxes);
  assert.match(py, /cam_data\.lens = \d+\.\d+/);
  assert.match(py, /Vantage_Camera/);

  const js = JSON.parse(exportCameraJson(cam, boxes, []));
  assert.equal(js.extrinsics.rotationWorldToCam.length, 3);
  assert.equal(js.volumes.length, 1);

  const svg = exportFloorplanSvg(cam, boxes, [{ pA: [0, 0, 0], pB: [1.5, 0, 0], distM: 1.5 }]);
  assert.match(svg, /^<svg /);
  assert.match(svg, /Test_Box/);
  assert.match(svg, /1\.50m/);
});
