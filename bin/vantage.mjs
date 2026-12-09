#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { solveCameraFromScene, boxFromFloorCorners } from '../public/core/camera_solver.mjs';
import { boxesToObj, exportBlenderScript, exportCameraJson, exportFloorplanSvg } from '../public/core/exporter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, inlineV] = a.slice(2).split('=', 2);
      const val = inlineV !== undefined ? inlineV : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true);
      flags[k] = val;
    } else {
      pos.push(a);
    }
  }
  return { cmd: pos[0] || 'help', flags };
}

function help() {
  console.log(`vantage - Single-Photo 3D Camera Calibration, Metric Photogrammetry & Export CLI

Usage:
  vantage ui [--port 4325]
  vantage solve --in scene.json [--format json|blender|obj] [--out out.py]
`);
}

async function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  if (cmd === 'help' || flags.help) {
    help();
    return;
  }

  if (cmd === 'solve') {
    if (!flags.in || !fs.existsSync(flags.in)) throw new Error('Pass --in <scene.json>');
    const spec = JSON.parse(fs.readFileSync(flags.in, 'utf8'));
    const cam = solveCameraFromScene(spec);
    const boxes = (spec.boxRefs || [])
      .map((r) => boxFromFloorCorners(cam, r.aPx[0], r.aPx[1], r.bPx[0], r.bPx[1], r.minZ, r.maxZ, r.label))
      .filter(Boolean);

    const fmt = flags.format || 'json';
    let out = '';
    if (fmt === 'blender') out = exportBlenderScript(cam, boxes);
    else if (fmt === 'obj') out = boxesToObj(boxes);
    else if (fmt === 'svg') out = exportFloorplanSvg(cam, boxes);
    else out = exportCameraJson(cam, boxes);

    if (flags.out) {
      fs.writeFileSync(flags.out, out, 'utf8');
      console.error(`Solved (${cam.modeLabel}): ${cam.focalMm35}mm equiv, camPos=[${cam.camPos.map((n) => n.toFixed(2)).join(', ')}] -> ${flags.out}`);
    } else {
      process.stdout.write(out);
    }
    return;
  }

  if (cmd === 'ui') {
    const port = Number(flags.port || 4325);
    const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
    const server = http.createServer((req, res) => {
      const p = new URL(req.url || '/', 'http://127.0.0.1').pathname;
      const abs = path.resolve(PUBLIC_DIR, p === '/' ? 'index.html' : p.replace(/^\/+/, ''));
      if (!abs.startsWith(PUBLIC_DIR) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404); return res.end('Not Found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream' });
      fs.createReadStream(abs).pipe(res);
    });
    server.listen(port, '127.0.0.1', () => console.log(`Vantage studio listening on http://127.0.0.1:${port}`));
    return;
  }

  help();
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exitCode = 1;
});
