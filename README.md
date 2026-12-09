# vantage

Zero-upload single-photo 3D camera calibration, metric photogrammetry, WebGL2 projective-texture 3D orbiting, and perspective surface un-warping studio.

## Why LLMs cannot replace it

- **Exact projective geometry:** Computes focal length, 3-point triangle orthocenters, and $SO(3)$ polar-orthonormalized extrinsic rotations from vanishing line intersections ($f = \sqrt{-(u_1 u_2 + v_1 v_2)}$).
- **Metric 3D ray-casting from one photograph:** Intersects rays with floor planes and vertical poles to measure dimensions in real meters and test 3D volumes inside a room.
- **Hardware WebGL2 projective UV shaders:** Projects raw photo pixels inversely onto 3D geometry in real time so you orbit freely inside any single photograph and extract fronto-parallel rectified PNG textures via 4-point DLT homography.

## Usage

```bash
npm test
npm start
```
