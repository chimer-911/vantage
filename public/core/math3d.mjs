/**
 * Core 3D linear algebra, homogeneous vanishing intersection,
 * Gaussian elimination, SO(3) polar orthonormalization, and 4-point DLT homography.
 */

export function v3(x = 0, y = 0, z = 0) {
  return [x, y, z];
}

export function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm3(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

export function normalize3(a) {
  const n = norm3(a);
  return n > 1e-12 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 1];
}

/**
 * Intersect two 2D segments p1->p2 and q1->q2 in homogeneous P^2 coordinates.
 * Returns { finite: boolean, x, y, dx, dy } where (dx, dy) is unit direction when lines are nearly parallel.
 */
export function intersectLinesHomogeneous(segA, segB) {
  const l1 = cross3([segA.x1, segA.y1, 1], [segA.x2, segA.y2, 1]);
  const l2 = cross3([segB.x1, segB.y1, 1], [segB.x2, segB.y2, 1]);
  const h = cross3(l1, l2);
  const w = h[2];
  const l1n = Math.hypot(l1[0], l1[1]) || 1;
  const l2n = Math.hypot(l2[0], l2[1]) || 1;
  const sinTheta = Math.abs(w) / (l1n * l2n);

  if (sinTheta > 1e-4 && Math.abs(w) > 1e-9) {
    return {
      finite: true,
      x: h[0] / w,
      y: h[1] / w,
      parallel: false,
    };
  }

  // Ideal vanishing point at infinity along averaged segment tangent
  const dirA = normalize3([segA.x2 - segA.x1, segA.y2 - segA.y1, 0]);
  let dirB = normalize3([segB.x2 - segB.x1, segB.y2 - segB.y1, 0]);
  if (dot3(dirA, dirB) < 0) dirB = scale3(dirB, -1);
  const avg = normalize3(add3(dirA, dirB));
  return {
    finite: false,
    x: avg[0],
    y: avg[1],
    parallel: true,
  };
}

/**
 * Solve N x N linear system A * x = b using partial-pivoted Gaussian elimination.
 */
export function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > maxVal) {
        maxVal = Math.abs(M[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) throw new Error('Singular linear system in solver');
    if (pivotRow !== col) {
      [M[col], M[pivotRow]] = [M[pivotRow], M[col]];
    }

    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Compute determinant of 3x3 row-major matrix.
 */
export function det3(R) {
  return (
    R[0][0] * (R[1][1] * R[2][2] - R[1][2] * R[2][1]) -
    R[0][1] * (R[1][0] * R[2][2] - R[1][2] * R[2][0]) +
    R[0][2] * (R[1][0] * R[2][1] - R[1][1] * R[2][0])
  );
}

/**
 * Project a near-orthogonal 3x3 matrix [c0, c1, c2] onto nearest SO(3) rotation via iterative Higham polar decomposition.
 */
export function polarOrthonormalizeSO3(cols) {
  let M = [
    [cols[0][0], cols[1][0], cols[2][0]],
    [cols[0][1], cols[1][1], cols[2][1]],
    [cols[0][2], cols[1][2], cols[2][2]],
  ];

  // Ensure positive initial determinant before polar iterations
  if (det3(M) < 0) {
    M[0][2] *= -1;
    M[1][2] *= -1;
    M[2][2] *= -1;
  }

  const inv3 = (A) => {
    const d = det3(A);
    if (Math.abs(d) < 1e-12) return null;
    const invD = 1 / d;
    return [
      [(A[1][1] * A[2][2] - A[1][2] * A[2][1]) * invD, (A[0][2] * A[2][1] - A[0][1] * A[2][2]) * invD, (A[0][1] * A[1][2] - A[0][2] * A[1][1]) * invD],
      [(A[1][2] * A[2][0] - A[1][0] * A[2][2]) * invD, (A[0][0] * A[2][2] - A[0][2] * A[2][0]) * invD, (A[0][2] * A[1][0] - A[0][0] * A[1][2]) * invD],
      [(A[1][0] * A[2][1] - A[1][1] * A[2][0]) * invD, (A[0][1] * A[2][0] - A[0][0] * A[2][1]) * invD, (A[0][0] * A[1][1] - A[0][1] * A[1][0]) * invD],
    ];
  };

  for (let it = 0; it < 8; it++) {
    const inv = inv3(M);
    if (!inv) break;
    // M_{k+1} = 0.5 * (M + M^{-T})
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        M[r][c] = 0.5 * (M[r][c] + inv[c][r]);
      }
    }
  }
  return M; // rows = camera axes, columns = world X, Y, Z basis expressed in camera coords
}

export function mulMat3Vec3(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}

export function transpose3(M) {
  return [
    [M[0][0], M[1][0], M[2][0]],
    [M[0][1], M[1][1], M[2][1]],
    [M[0][2], M[1][2], M[2][2]],
  ];
}

/**
 * Solve 3x3 planar homography H mapping destination rectangle (u, v) -> source image (x, y).
 * srcPts: [{x, y}, ...] (4 corners), dstPts: [{x, y}, ...] (4 corners).
 */
export function solveHomography4pt(dstPts, srcPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }
  const h = solveLinearSystem(A, b);
  return [
    [h[0], h[1], h[2]],
    [h[3], h[4], h[5]],
    [h[6], h[7], 1],
  ];
}

export function applyHomography(H, x, y) {
  const w = H[2][0] * x + H[2][1] * y + H[2][2];
  return {
    x: (H[0][0] * x + H[0][1] * y + H[0][2]) / (w || 1e-12),
    y: (H[1][0] * x + H[1][1] * y + H[1][2]) / (w || 1e-12),
  };
}
