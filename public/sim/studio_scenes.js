/**
 * Ground-truth synthetic architectural calibration scenes rendered deterministically via
 * true pinhole projection + soft sun-shaft shading + surface textures.
 * Used as zero-upload default calibration stages whose exact vanishing geometry,
 * doorway metrics, and 3D room volume match solver output to sub-pixel precision.
 */

function makeCameraMatrices(width, height, camPos, lookAt, focalMm = 28) {
  const fPx = (focalMm / 36.0) * Math.max(width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };

  // Forward along +camZ, Right along +camX, Down along +camY
  const fwd = norm(sub(lookAt, camPos));
  const worldUp = [0, 0, 1];
  const right = norm(cross(fwd, worldUp));
  const down = norm(cross(fwd, right)); // right x down = fwd -> det=+1!

  const project = ([X, Y, Z]) => {
    const d = sub([X, Y, Z], camPos);
    const xc = d[0] * right[0] + d[1] * right[1] + d[2] * right[2];
    const yc = d[0] * down[0] + d[1] * down[1] + d[2] * down[2];
    const zc = d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2];
    return [cx + fPx * (xc / zc), cy + fPx * (yc / zc)];
  };

  return { project, fPx, cx, cy };
}

function drawQuad(ctx, pts, fillStyle, strokeStyle = null, lineWidth = 1) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function renderLoftScene(width = 1280, height = 800) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Room spans X: [0..5.2m], Y: [0..5.8m], Z: [0..3.1m]
  const camPos = [4.35, 0.35, 1.56];
  const lookAt = [1.45, 3.85, 1.38];
  const { project } = makeCameraMatrices(width, height, camPos, lookAt, 26);

  // Soft overcast skylight backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#9eb6cc');
  bg.addColorStop(1, '#dce5ee');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Floor base concrete-oak slab (X: 0..5.2, Y: 0..5.8, Z: 0)
  drawQuad(ctx, [project([0, 0, 0]), project([5.2, 0, 0]), project([5.2, 5.8, 0]), project([0, 5.8, 0])], '#7c5d41');

  // Oak plank lines along Y (depth) + subtle cross seams along X
  ctx.strokeStyle = 'rgba(32, 20, 10, 0.32)';
  ctx.lineWidth = 1.2;
  for (let x = 0; x <= 5.2; x += 0.32) {
    const a = project([x, 0.2, 0]);
    const b = project([x, 5.8, 0]);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  for (let y = 0.6; y <= 5.6; y += 0.65) {
    const a = project([0, y, 0]);
    const b = project([5.2, y, 0]);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }

  // Woven gallery rug on floor (X: 1.0..3.6, Y: 1.6..4.3, Z: 0.005)
  drawQuad(
    ctx,
    [project([1.0, 1.6, 0.004]), project([3.6, 1.6, 0.004]), project([3.6, 4.3, 0.004]), project([1.0, 4.3, 0.004])],
    '#c8c3b8',
    '#8f897d',
    1.5
  );
  // Geometric pattern on rug (great for testing perspective un-warp!)
  drawQuad(
    ctx,
    [project([1.25, 1.85, 0.006]), project([3.35, 1.85, 0.006]), project([3.35, 4.05, 0.006]), project([1.25, 4.05, 0.006])],
    null,
    '#4d5c6b',
    3
  );
  drawQuad(
    ctx,
    [project([1.8, 2.35, 0.006]), project([2.8, 2.35, 0.006]), project([2.8, 3.55, 0.006]), project([1.8, 3.55, 0.006])],
    '#b56e52'
  );

  // Back wall (Y = 5.8, X: 0..5.2, Z: 0..3.1)
  const backGrad = ctx.createLinearGradient(0, project([0, 5.8, 3.1])[1], 0, project([0, 5.8, 0])[1]);
  backGrad.addColorStop(0, '#cfd4da');
  backGrad.addColorStop(1, '#adb4bd');
  drawQuad(ctx, [project([0, 5.8, 0]), project([5.2, 5.8, 0]), project([5.2, 5.8, 3.1]), project([0, 5.8, 3.1])], backGrad, '#5d6570', 1.2);

  // Left wall (X = 0, Y: 0..5.8, Z: 0..3.1) with sunlit window cutout
  const leftGrad = ctx.createLinearGradient(project([0, 0.4, 1.5])[0], 0, project([0, 5.8, 1.5])[0], 0);
  leftGrad.addColorStop(0, '#e3e6ea');
  leftGrad.addColorStop(1, '#bcc2cb');
  drawQuad(ctx, [project([0, 0, 0]), project([0, 5.8, 0]), project([0, 5.8, 3.1]), project([0, 0, 3.1])], leftGrad, '#5d6570', 1.2);

  // Architectural Ceiling Slab (Z = 3.1)
  drawQuad(ctx, [project([0, 0, 3.1]), project([5.2, 0, 3.1]), project([5.2, 5.8, 3.1]), project([0, 5.8, 3.1])], '#8e96a1');

  // Exposed dark concrete ceiling beam along X (Y: 3.1..3.45, Z: 2.82..3.1)
  drawQuad(ctx, [project([0, 3.1, 2.82]), project([5.2, 3.1, 2.82]), project([5.2, 3.1, 3.1]), project([0, 3.1, 3.1])], '#4b525c');
  drawQuad(ctx, [project([0, 3.1, 2.82]), project([5.2, 3.1, 2.82]), project([5.2, 3.45, 2.82]), project([0, 3.45, 2.82])], '#3c424b');

  // Window recess on Left Wall (X = 0, Y: 1.5..3.9, Z: 0.9..2.55)
  const winPts = [project([0, 1.5, 0.9]), project([0, 3.9, 0.9]), project([0, 3.9, 2.55]), project([0, 1.5, 2.55])];
  const skyG = ctx.createLinearGradient(winPts[0][0], winPts[2][1], winPts[1][0], winPts[0][1]);
  skyG.addColorStop(0, '#bae6fd');
  skyG.addColorStop(1, '#f0f9ff');
  drawQuad(ctx, winPts, skyG, '#2d333b', 4);
  const midBot = project([0, 2.7, 0.9]);
  const midTop = project([0, 2.7, 2.55]);
  ctx.strokeStyle = '#2d333b'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(midBot[0], midBot[1]); ctx.lineTo(midTop[0], midTop[1]); ctx.stroke();

  // Warm sun shaft cast across the floor
  drawQuad(
    ctx,
    [project([0.1, 1.6, 0.002]), project([2.4, 2.1, 0.002]), project([2.6, 4.1, 0.002]), project([0.1, 3.8, 0.002])],
    'rgba(255, 244, 214, 0.25)'
  );

  // Doorway frame on Back Wall right side (X: 3.6..4.52, Y: 5.79, Z: 0..2.04m standard height!)
  drawQuad(
    ctx,
    [project([3.6, 5.79, 0]), project([4.52, 5.79, 0]), project([4.52, 5.79, 2.04]), project([3.6, 5.79, 2.04])],
    '#524236',
    '#282019',
    2.5
  );
  // Door inset panel
  drawQuad(
    ctx,
    [project([3.68, 5.79, 0.06]), project([4.44, 5.79, 0.06]), project([4.44, 5.79, 1.97]), project([3.68, 5.79, 1.97])],
    '#665344'
  );

  // Framed Geometric Bauhaus Art on Back Wall (Y = 5.78, X: 1.0..2.1, Z: 1.15..2.35)
  drawQuad(ctx, [project([1.0, 5.78, 1.15]), project([2.1, 5.78, 1.15]), project([2.1, 5.78, 2.35]), project([1.0, 5.78, 2.35])], '#f5f2eb', '#1f2329', 3);
  drawQuad(ctx, [project([1.14, 5.77, 1.3]), project([1.65, 5.77, 1.3]), project([1.65, 5.77, 2.18]), project([1.14, 5.77, 2.18])], '#d97757');
  drawQuad(ctx, [project([1.52, 5.76, 1.48]), project([1.96, 5.76, 1.48]), project([1.96, 5.76, 2.02]), project([1.52, 5.76, 2.02])], '#243b53');

  // Credenza / Console Cabinet (X: 0.85..2.85, Y: 5.22..5.78, Z: 0..0.72)
  const drawBox = (x0, x1, y0, y1, z0, z1, colFront, colSide, colTop) => {
    // Front face y = y0
    drawQuad(ctx, [project([x0, y0, z0]), project([x1, y0, z0]), project([x1, y0, z1]), project([x0, y0, z1])], colFront, '#1e2024', 1.2);
    // Right face x = x1 (visible when camera x > x1)
    if (camPos[0] > x1) {
      drawQuad(ctx, [project([x1, y0, z0]), project([x1, y1, z0]), project([x1, y1, z1]), project([x1, y0, z1])], colSide, '#1e2024', 1.2);
    } else if (camPos[0] < x0) {
      drawQuad(ctx, [project([x0, y1, z0]), project([x0, y0, z0]), project([x0, y0, z1]), project([x0, y1, z1])], colSide, '#1e2024', 1.2);
    }
    // Top face z = z1
    if (camPos[2] > z1) {
      drawQuad(ctx, [project([x0, y0, z1]), project([x1, y0, z1]), project([x1, y1, z1]), project([x0, y1, z1])], colTop, '#1e2024', 1.2);
    }
  };
  drawBox(0.85, 2.85, 5.22, 5.78, 0, 0.72, '#453528', '#33261d', '#5c4736');

  // Coffee Table in Room Center (X: 1.55..2.85, Y: 2.35..3.25, Z: 0..0.42)
  drawBox(1.55, 2.85, 2.35, 3.25, 0, 0.42, '#2d333b', '#22272e', '#404854');

  // Compute exact vanishing guides directly from true 3D parallel architectural edges!
  const seg = (a, b) => {
    const p = project(a);
    const q = project(b);
    return { x1: p[0], y1: p[1], x2: q[0], y2: q[1] };
  };

  return {
    id: 'loft',
    label: 'Architectural Loft',
    canvas,
    guides: {
      x: [seg([0, 5.8, 0], [5.2, 5.8, 0]), seg([0, 3.1, 2.82], [5.2, 3.1, 2.82])],
      y: [seg([0, 0.2, 0], [0, 5.8, 0]), seg([0, 1.5, 2.55], [0, 3.9, 2.55])],
      z: [seg([0, 5.8, 0], [0, 5.8, 3.1]), seg([4.52, 5.79, 0], [4.52, 5.79, 2.04])],
    },
    origin: { x: project([0, 5.8, 0])[0], y: project([0, 5.8, 0])[1] },
    scaleRef: {
      ax: project([3.6, 5.79, 0])[0],
      ay: project([3.6, 5.79, 0])[1],
      bx: project([3.6, 5.79, 2.04])[0],
      by: project([3.6, 5.79, 2.04])[1],
      lengthM: 2.04,
      mode: 'vertical',
      label: 'Doorway Height (2.04 m)',
    },
    boxRefs: [
      { label: 'Floor_Slab', aPx: project([0, 0, 0]), bPx: project([5.2, 5.8, 0]), minZ: -0.06, maxZ: 0 },
      { label: 'Back_Wall', aPx: project([0, 5.8, 0]), bPx: project([5.2, 5.92, 0]), minZ: 0, maxZ: 3.1 },
      { label: 'Left_Wall', aPx: project([-0.12, 0, 0]), bPx: project([0, 5.8, 0]), minZ: 0, maxZ: 3.1 },
      { label: 'Credenza', aPx: project([0.85, 5.22, 0]), bPx: project([2.85, 5.78, 0]), minZ: 0, maxZ: 0.72 },
      { label: 'Coffee_Table', aPx: project([1.55, 2.35, 0]), bPx: project([2.85, 3.25, 0]), minZ: 0, maxZ: 0.42 },
    ],
    textureQuad: [
      project([1.0, 5.78, 2.35]),
      project([2.1, 5.78, 2.35]),
      project([2.1, 5.78, 1.15]),
      project([1.0, 5.78, 1.15]),
    ].map(([x, y]) => ({ x, y })),
    measureRefs: [
      { kind: 'ground', label: 'Table Width', aPx: project([1.55, 2.35, 0]), bPx: project([2.85, 2.35, 0]) },
      { kind: 'vertical', label: 'Door Height', aPx: project([3.6, 5.79, 0]), bPx: project([3.6, 5.79, 2.04]) },
    ],
  };
}

function renderFacadeScene(width = 1280, height = 800) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Modern corner building exterior seen looking slightly upward (true 3-point perspective!)
  const camPos = [12.5, -9.5, 1.72];
  const lookAt = [3.0, 3.0, 4.4];
  const { project } = makeCameraMatrices(width, height, camPos, lookAt, 24);

  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.78);
  sky.addColorStop(0, '#0f2942');
  sky.addColorStop(1, '#5885af');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // Asphalt Plaza Ground Z = 0
  drawQuad(ctx, [project([-6, -6, 0]), project([18, -6, 0]), project([18, 18, 0]), project([-6, 18, 0])], '#272a30');
  // Paving stone grid
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let i = -2; i <= 14; i += 2) {
    const a = project([i, -2, 0]); const b = project([i, 12, 0]);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    const c = project([-2, i, 0]); const d = project([12, i, 0]);
    ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.stroke();
  }

  // Main Tower Volume: X: [0..6.4m], Y: [0..6.4m], Z: [0..10.5m]
  // Front-facing south facade Y = 0
  drawQuad(ctx, [project([0, 0, 0]), project([6.4, 0, 0]), project([6.4, 0, 10.5]), project([0, 0, 10.5])], '#cbd5e1', '#334155', 1.5);
  // Right-facing east facade X = 6.4 (in shadow)
  drawQuad(ctx, [project([6.4, 0, 0]), project([6.4, 6.4, 0]), project([6.4, 6.4, 10.5]), project([6.4, 0, 10.5])], '#64748b', '#1e293b', 1.5);

  // Architectural glass ribbon windows on Y = 0 & X = 6.4
  for (const floorZ of [3.4, 6.8]) {
    drawQuad(ctx, [project([0.5, 0, floorZ]), project([5.9, 0, floorZ]), project([5.9, 0, floorZ + 2.2]), project([0.5, 0, floorZ + 2.2])], '#1e3a5f', '#0f172a', 2);
    drawQuad(ctx, [project([6.4, 0.5, floorZ]), project([6.4, 5.9, floorZ]), project([6.4, 5.9, floorZ + 2.2]), project([6.4, 0.5, floorZ + 2.2])], '#0f233d', '#0f172a', 2);
  }

  // Ground Floor Lobby Entrance on Y = 0 (3.0m height)
  drawQuad(ctx, [project([1.6, 0, 0]), project([4.8, 0, 0]), project([4.8, 0, 2.7]), project([1.6, 0, 2.7])], '#111827', '#f59e0b', 2);
  // Illuminated Signage Banner (rectifiable quad test!)
  drawQuad(ctx, [project([1.6, -0.02, 2.75]), project([4.8, -0.02, 2.75]), project([4.8, -0.02, 3.25]), project([1.6, -0.02, 3.25])], '#f59e0b', '#1e293b', 2);

  const seg = (a, b) => {
    const p = project(a);
    const q = project(b);
    return { x1: p[0], y1: p[1], x2: q[0], y2: q[1] };
  };

  return {
    id: 'facade',
    label: 'Corner Tower (3-Point)',
    canvas,
    guides: {
      x: [seg([0, 0, 0], [6.4, 0, 0]), seg([0.5, 0, 9.0], [5.9, 0, 9.0])],
      y: [seg([6.4, 0, 0], [6.4, 6.4, 0]), seg([6.4, 0.5, 9.0], [6.4, 5.9, 9.0])],
      z: [seg([6.4, 0, 0], [6.4, 0, 10.5]), seg([0, 0, 0], [0, 0, 10.5])],
    },
    origin: { x: project([6.4, 0, 0])[0], y: project([6.4, 0, 0])[1] },
    scaleRef: {
      ax: project([1.6, 0, 0])[0],
      ay: project([1.6, 0, 0])[1],
      bx: project([4.8, 0, 0])[0],
      by: project([4.8, 0, 0])[1],
      lengthM: 3.2,
      mode: 'ground',
      label: 'Lobby Width (3.20 m)',
    },
    boxRefs: [
      { label: 'Plaza_Ground', aPx: project([-2, -2, 0]), bPx: project([10, 10, 0]), minZ: -0.08, maxZ: 0 },
      { label: 'Corner_Tower', aPx: project([0, 0, 0]), bPx: project([6.4, 6.4, 0]), minZ: 0, maxZ: 10.5 },
    ],
    textureQuad: [
      project([0.5, 0, 9.0]),
      project([5.9, 0, 9.0]),
      project([5.9, 0, 6.8]),
      project([0.5, 0, 6.8]),
    ].map(([x, y]) => ({ x, y })),
    measureRefs: [
      { kind: 'ground', label: 'Lobby Width', aPx: project([1.6, 0, 0]), bPx: project([4.8, 0, 0]) },
      { kind: 'vertical', label: 'Tower Height', aPx: project([6.4, 0, 0]), bPx: project([6.4, 0, 10.5]) },
    ],
  };
}

export function createStudioScene(sceneId = 'loft') {
  return sceneId === 'facade' ? renderFacadeScene() : renderLoftScene();
}
