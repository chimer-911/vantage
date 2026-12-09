/**
 * Single-view camera calibration solver from 1/2/3 vanishing points,
 * metric scale calibration (ground or vertical reference), inverse 3D ray-casting,
 * and camera projection matrices for WebGL2 and Blender/OBJ exports.
 */

import {
  add3,
  sub3,
  scale3,
  dot3,
  cross3,
  norm3,
  normalize3,
  intersectLinesHomogeneous,
  polarOrthonormalizeSO3,
  mulMat3Vec3,
  transpose3,
} from './math3d.mjs';

/**
 * Average intersection of 2+ segments for an axis.
 */
export function computeAxisVanishing(segments) {
  if (!segments || segments.length < 2) return null;
  return intersectLinesHomogeneous(segments[0], segments[1]);
}

/**
 * Compute triangle orthocenter of three 2D finite points (vx, vy, vz).
 */
function orthocenter2D(p1, p2, p3) {
  // Altitude 1 through p1 perpendicular to (p2 -> p3)
  // Altitude 2 through p2 perpendicular to (p1 -> p3)
  const dx23 = p3.x - p2.x;
  const dy23 = p3.y - p2.y;
  const dx13 = p3.x - p1.x;
  const dy13 = p3.y - p1.y;

  const det = dx23 * dy13 - dy23 * dx13;
  if (Math.abs(det) < 1e-6) return null;

  const c1 = dx23 * p1.x + dy23 * p1.y;
  const c2 = dx13 * p2.x + dy13 * p2.y;

  return {
    x: (c1 * dy13 - dy23 * c2) / det,
    y: (dx23 * c2 - c1 * dx13) / det,
  };
}

/**
 * Orient two horizontal camera-space rays r1, r2 so both point forward into scene (z >= 0)
 * and their cross product points UP (negative camera-y), returning [hatX, hatY, hatZ].
 */
function orientHorizontalFrame(d1, d2) {
  let a = normalize3(d1);
  let b = normalize3(d2);
  if (a[2] < 0) a = scale3(a, -1);
  if (b[2] < 0) b = scale3(b, -1);

  // Assign rightward axis as X and leftward/forward axis as Y so X x Y = +Z (camY < 0, i.e., UP)
  let c = cross3(a, b);
  if (c[1] > 0) {
    // Swap so cross points UP (camY < 0)
    [a, b] = [b, a];
    c = cross3(a, b);
  }
  const R = polarOrthonormalizeSO3([a, b, normalize3(c)]);
  return R;
}

/**
 * Solve camera intrinsic parameters (fPx, focalMm35, fovXDeg, fovYDeg, cx, cy)
 * and extrinsic orientation + metric camera position from vanishing guides.
 */
export function solveCameraFromScene({
  width,
  height,
  guides,
  origin = { x: width * 0.5, y: height * 0.72 },
  scaleRef = null,
  fallbackFocalMm = 35,
  defaultCamHeightM = 1.6,
}) {
  const S = Math.max(width, height) * 0.5;
  let cx = width * 0.5;
  let cy = height * 0.5;

  const vx = computeAxisVanishing(guides.x);
  const vy = computeAxisVanishing(guides.y);
  const vz = computeAxisVanishing(guides.z);

  const finiteVps = [
    vx?.finite ? { axis: 'x', pt: vx } : null,
    vy?.finite ? { axis: 'y', pt: vy } : null,
    vz?.finite ? { axis: 'z', pt: vz } : null,
  ].filter(Boolean);

  // Optional 3-VP orthocenter refinement for principal point (bounded conservatively near frame center)
  if (finiteVps.length === 3) {
    const oc = orthocenter2D(finiteVps[0].pt, finiteVps[1].pt, finiteVps[2].pt);
    if (oc && Math.hypot(oc.x - cx, oc.y - cy) < S * 0.35) {
      const u1 = (vx.x - oc.x) / S;
      const v1 = (vx.y - oc.y) / S;
      const u2 = (vy.x - oc.x) / S;
      const v2 = (vy.y - oc.y) / S;
      if (-(u1 * u2 + v1 * v2) > 0.05) {
        cx = oc.x;
        cy = oc.y;
      }
    }
  }

  // Compute focal length from any two finite orthogonal vanishing points
  let fn = null;
  let modeLabel = '1-Point Preset';

  for (let i = 0; i < finiteVps.length; i++) {
    for (let j = i + 1; j < finiteVps.length; j++) {
      const p = finiteVps[i].pt;
      const q = finiteVps[j].pt;
      const f2 = -(((p.x - cx) / S) * ((q.x - cx) / S) + ((p.y - cy) / S) * ((q.y - cy) / S));
      if (f2 > 0.04 && f2 < 64) {
        fn = Math.sqrt(f2);
        modeLabel = finiteVps.length === 3 ? '3-Point Orthocenter' : '2-Point Horizon';
        break;
      }
    }
    if (fn !== null) break;
  }

  if (fn === null) {
    // 1-point perspective fallback using adjustable 35mm-equiv focal length slider
    fn = (fallbackFocalMm / 36.0) * (Math.max(width, height) / S);
    modeLabel = finiteVps.length === 1 ? '1-Point Assisted' : 'Manual Optics';
  }

  const fPx = fn * S;
  const focalMm35 = (fPx / Math.max(width, height)) * 36.0;
  const fovYDeg = (2 * Math.atan((height * 0.5) / fPx) * 180) / Math.PI;
  const fovXDeg = (2 * Math.atan((width * 0.5) / fPx) * 180) / Math.PI;

  const rayFromVp = (vp, fallbackDir) => {
    if (!vp) return normalize3(fallbackDir);
    if (!vp.finite) return normalize3([vp.x, vp.y, 0]);
    return normalize3([(vp.x - cx) / S, (vp.y - cy) / S, fn]);
  };

  // Build world-to-cam rotation R_cw (columns = world X, Y, Z expressed in camera coordinates)
  let Rcw;
  if (vx && vy) {
    const dx = rayFromVp(vx, [1, 0, 0]);
    const dy = rayFromVp(vy, [0, 0, 1]);
    Rcw = orientHorizontalFrame(dx, dy);
  } else if (vy && vz) {
    let dz = rayFromVp(vz, [0, -1, 0]);
    if (dz[1] > 0) dz = scale3(dz, -1); // +Z points upward (negative camera Y)
    let dy = rayFromVp(vy, [0, 0, 1]);
    if (dy[2] < 0) dy = scale3(dy, -1);
    const dx = normalize3(cross3(dy, dz));
    Rcw = polarOrthonormalizeSO3([dx, dy, dz]);
  } else if (vx && vz) {
    let dz = rayFromVp(vz, [0, -1, 0]);
    if (dz[1] > 0) dz = scale3(dz, -1);
    let dx = rayFromVp(vx, [1, 0, 0]);
    if (dx[0] < 0) dx = scale3(dx, -1);
    const dy = normalize3(cross3(dz, dx));
    Rcw = polarOrthonormalizeSO3([dx, dy, dz]);
  } else {
    // 1-point center fallback or identity
    const dx = rayFromVp(vx, [1, 0, 0]);
    const dy = rayFromVp(vy, [0, 0, 1]);
    Rcw = orientHorizontalFrame(dx, dy);
  }

  const Rwc = transpose3(Rcw); // cam-to-world

  const imageToWorldDir = (x, y) => {
    const dCam = normalize3([(x - cx) / S, (y - cy) / S, fn]);
    return normalize3(mulMat3Vec3(Rwc, dCam));
  };

  // Determine unit-height camera center relative to origin point on floor Z=0
  const rOrig = imageToWorldDir(origin.x, origin.y);
  const unitHeight = 1.0;
  let tOrig = Math.abs(rOrig[2]) > 1e-4 ? -unitHeight / rOrig[2] : 4.0;
  if (tOrig <= 0) tOrig = 4.0;
  let camPosUnit = scale3(rOrig, -tOrig);
  camPosUnit[2] = unitHeight;

  // Compute metric scale factor from user reference line (if provided)
  let scaleM = defaultCamHeightM;
  if (scaleRef && scaleRef.lengthM > 0) {
    if (scaleRef.mode === 'vertical') {
      const baseRay = imageToWorldDir(scaleRef.ax, scaleRef.ay);
      const topRay = imageToWorldDir(scaleRef.bx, scaleRef.by);
      if (Math.abs(baseRay[2]) > 1e-4) {
        const tb = -unitHeight / baseRay[2];
        if (tb > 0) {
          const basePt = add3(camPosUnit, scale3(baseRay, tb));
          // Intersect topRay with vertical pole (basePt.x, basePt.y, Z) via 2D least-squares
          const dxy = Math.hypot(topRay[0], topRay[1]);
          const dxBase = basePt[0] - camPosUnit[0];
          const dyBase = basePt[1] - camPosUnit[1];
          const tTop = dxy > 1e-5
            ? ((dxBase * topRay[0] + dyBase * topRay[1]) / (topRay[0] * topRay[0] + topRay[1] * topRay[1]))
            : tb;
          const zTop = camPosUnit[2] + tTop * topRay[2];
          const unitH = Math.abs(zTop - basePt[2]);
          if (unitH > 1e-4) {
            scaleM = scaleRef.lengthM / unitH;
          }
        }
      }
    } else {
      // Ground reference segment
      const rA = imageToWorldDir(scaleRef.ax, scaleRef.ay);
      const rB = imageToWorldDir(scaleRef.bx, scaleRef.by);
      if (Math.abs(rA[2]) > 1e-4 && Math.abs(rB[2]) > 1e-4) {
        const tA = -unitHeight / rA[2];
        const tB = -unitHeight / rB[2];
        if (tA > 0 && tB > 0) {
          const pA = add3(camPosUnit, scale3(rA, tA));
          const pB = add3(camPosUnit, scale3(rB, tB));
          const unitDist = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
          if (unitDist > 1e-4) {
            scaleM = scaleRef.lengthM / unitDist;
          }
        }
      }
    }
  }

  // Clamp metric camera height to sensible physical bounds
  scaleM = Math.max(0.05, Math.min(250, scaleM));
  const camPos = scale3(camPosUnit, scaleM);

  // Extract human-readable camera attitude: forward direction = Rcw^T * [0, 0, 1]
  const camFwd = mulMat3Vec3(Rwc, [0, 0, 1]);
  const camRight = mulMat3Vec3(Rwc, [1, 0, 0]);
  const pitchDeg = (Math.asin(Math.max(-1, Math.min(1, camFwd[2]))) * 180) / Math.PI;
  const rollDeg = (Math.asin(Math.max(-1, Math.min(1, camRight[2]))) * 180) / Math.PI;
  const yawDeg = (Math.atan2(camFwd[0], camFwd[1]) * 180) / Math.PI;

  const cam = {
    width,
    height,
    S,
    cx,
    cy,
    fn,
    fPx,
    focalMm35: Number(focalMm35.toFixed(1)),
    fovXDeg: Number(fovXDeg.toFixed(1)),
    fovYDeg: Number(fovYDeg.toFixed(1)),
    pitchDeg: Number(pitchDeg.toFixed(1)),
    rollDeg: Number(rollDeg.toFixed(1)),
    yawDeg: Number(yawDeg.toFixed(1)),
    camHeightM: Number(camPos[2].toFixed(2)),
    modeLabel,
    Rcw,
    Rwc,
    camPos,
    vx,
    vy,
    vz,
  };

  return cam;
}

/**
 * Project a 3D world point [X, Y, Z] into 2D image pixel coordinates { x, y, behind }.
 */
export function projectWorldToImage(cam, pWorld) {
  const rel = sub3(pWorld, cam.camPos);
  const pCam = mulMat3Vec3(cam.Rcw, rel);
  if (pCam[2] <= 1e-4) return { x: 0, y: 0, zCam: pCam[2], behind: true };
  return {
    x: cam.cx + cam.fPx * (pCam[0] / pCam[2]),
    y: cam.cy + cam.fPx * (pCam[1] / pCam[2]),
    zCam: pCam[2],
    behind: false,
  };
}

/**
 * Cast ray from pixel (px, py) onto horizontal plane Z = zPlane.
 */
export function raycastFloorPlane(cam, px, py, zPlane = 0) {
  const dCam = normalize3([(px - cam.cx) / cam.S, (py - cam.cy) / cam.S, cam.fn]);
  const dWorld = normalize3(mulMat3Vec3(cam.Rwc, dCam));
  if (Math.abs(dWorld[2]) < 1e-4) return null;
  const t = (zPlane - cam.camPos[2]) / dWorld[2];
  if (t <= 0 || t > 180) return null;
  return add3(cam.camPos, scale3(dWorld, t));
}

/**
 * Given a fixed ground base (bx, by, bz) and a dragged screen pixel (px, py),
 * solve closest point along the vertical line (bx, by, Z).
 */
export function raycastVerticalAtXY(cam, bx, by, px, py) {
  const dCam = normalize3([(px - cam.cx) / cam.S, (py - cam.cy) / cam.S, cam.fn]);
  const dWorld = normalize3(mulMat3Vec3(cam.Rwc, dCam));
  const xyDen = dWorld[0] * dWorld[0] + dWorld[1] * dWorld[1];
  if (xyDen < 1e-6) return null;
  const dx = bx - cam.camPos[0];
  const dy = by - cam.camPos[1];
  const t = (dx * dWorld[0] + dy * dWorld[1]) / xyDen;
  if (t <= 0 || t > 180) return [bx, by, 0];
  const z = cam.camPos[2] + t * dWorld[2];
  return [bx, by, Number(z.toFixed(3))];
}


/**
 * Construct an axis-aligned 3D architectural volume directly from two floor pixel coordinates
 * projected onto plane z = minZ, extruded to z = maxZ.
 */
export function boxFromFloorCorners(cam, ax, ay, bx, by, minZ = 0, maxZ = 1.0, label = 'Volume') {
  const pa = raycastFloorPlane(cam, ax, ay, minZ);
  const pb = raycastFloorPlane(cam, bx, by, minZ);
  if (!pa || !pb) return null;
  return {
    id: `box-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    label,
    minX: Math.min(pa[0], pb[0]),
    maxX: Math.max(pa[0], pb[0]),
    minY: Math.min(pa[1], pb[1]),
    maxY: Math.max(pa[1], pb[1]),
    minZ,
    maxZ,
  };
}
