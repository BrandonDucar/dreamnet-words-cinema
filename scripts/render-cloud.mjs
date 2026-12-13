import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { generateWordcraftWav } from './synth-audio.mjs';
import { synthesizeSharkAudio } from './synth-shark-audio.mjs';

const args = process.argv.slice(2);
function argVal(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const film = argVal('film', 'apex'); // 'apex' | 'wordcraft'
const overrideSec = Number(argVal('seconds', '0')) || 0;
const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'outputs', film);
fs.mkdirSync(OUT_DIR, { recursive: true });

const CONFIGS = {
  apex: {
    sceneFile: path.join(ROOT, 'src', 'shark-v2-scene.html'),
    durationSec: overrideSec || 30.0,
    globalHandle: '__APEX',
    posterSec: overrideSec ? Math.min(1.0, overrideSec * 0.5) : 13.9,
    sheetFracs: [0.06, 0.25, 0.45, 0.51, 0.76, 0.94],
    synth: (wavPath, dur) => synthesizeSharkAudio(wavPath, dur),
    prefix: 'apex-shark-words'
  },
  wordcraft: {
    sceneFile: path.join(ROOT, 'src', 'scene.html'),
    durationSec: overrideSec || 14.0,
    globalHandle: '__WORDCRAFT',
    posterSec: overrideSec ? Math.min(1.0, overrideSec * 0.5) : 5.8,
    sheetFracs: [0.08, 0.27, 0.41, 0.58, 0.73, 0.93],
    synth: (wavPath, dur) => generateWordcraftWav(wavPath, { durationSec: dur }),
    prefix: 'words-only-cinema'
  }
};

const cfg = CONFIGS[film];
if (!cfg) throw new Error(`Unknown film "${film}". Use --film apex or --film wordcraft.`);

const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function ffprobeMeta(filePath) {
  const raw = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,nb_frames,sample_rate,channels', '-of', 'json', filePath],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(raw);
  const v = parsed.streams.find((s) => s.codec_type === 'video');
  const a = parsed.streams.find((s) => s.codec_type === 'audio');
  return {
    bytes: fs.statSync(filePath).size,
    sha256: sha256File(filePath),
    duration: Number(Number(parsed.format.duration).toFixed(3)),
    video: { codec: v.codec_name, pix_fmt: v.pix_fmt, width: v.width, height: v.height, fps: v.r_frame_rate, nb_frames: Number(v.nb_frames) },
    audio: { codec: a.codec_name, sample_rate: Number(a.sample_rate), channels: a.channels }
  };
}

async function renderCut(browser, { label, width, height, audioPath, outMp4, posterOut, sheetOut }) {
  const fps = 30;
  const totalFrames = Math.max(15, Math.round(cfg.durationSec * fps));
  const posterFrame = Math.min(totalFrames - 1, Math.round(cfg.posterSec * fps));
  const sheetFrames = new Set(cfg.sheetFracs.map((f) => Math.min(totalFrames - 1, Math.round(f * (totalFrames - 1)))));
  const sheetDir = path.join(OUT_DIR, `_sheet_${label}`);
  fs.rmSync(sheetDir, { recursive: true, force: true });
  fs.mkdirSync(sheetDir, { recursive: true });

  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const sceneUrl = `${pathToFileURL(cfg.sceneFile).href}?w=${width}&h=${height}&t=0`;
  await page.goto(sceneUrl, { waitUntil: 'load' });

  const ff = spawn('ffmpeg', [
    '-y', '-f', 'image2pipe', '-vcodec', 'png', '-framerate', String(fps), '-i', '-',
    '-i', audioPath,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', String(fps),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart', '-shortest', outMp4
  ], { stdio: ['pipe', 'ignore', 'pipe'] });

  let ffErr = '';
  ff.stderr.on('data', (d) => { ffErr += d.toString(); });

  await page.evaluate((handleName) => {
    const mCanvas = document.createElement('canvas');
    mCanvas.width = 160;
    mCanvas.height = 160;
    const mCtx = mCanvas.getContext('2d', { willReadFrequently: true });
    let prev = null;
    window.__stepFrame = (t) => {
      const api = window[handleName];
      if (api?.renderFrame) api.renderFrame(t);
      else if (typeof window.renderFrame === 'function') window.renderFrame(t);
      const src = document.querySelector('canvas');
      mCtx.drawImage(src, 0, 0, 160, 160);
      const cur = mCtx.getImageData(0, 0, 160, 160).data;
      let mad = 0;
      if (prev) {
        let sum = 0;
        for (let i = 0; i < cur.length; i += 4) {
          sum += Math.abs(cur[i] - prev[i]) + Math.abs(cur[i + 1] - prev[i + 1]) + Math.abs(cur[i + 2] - prev[i + 2]);
        }
        mad = sum / (160 * 160 * 3);
      }
      prev = new Uint8ClampedArray(cur);
      return { mad, dataUrl: src.toDataURL('image/png') };
    };
  }, cfg.globalHandle);

  const mads = [];
  let sheetIdx = 0;
  for (let f = 0; f < totalFrames; f++) {
    const { mad, dataUrl } = await page.evaluate((sec) => window.__stepFrame(sec), f / fps);
    if (f > 0) mads.push(mad);
    const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    if (f === posterFrame) fs.writeFileSync(posterOut, buf);
    if (sheetFrames.has(f)) {
      sheetIdx++;
      fs.writeFileSync(path.join(sheetDir, `f_${String(sheetIdx).padStart(2, '0')}.png`), buf);
    }
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }

  ff.stdin.end();
  const code = await new Promise((r) => ff.on('close', r));
  await ctx.close();
  if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${ffErr.slice(-600)}`);

  const tileW = width > height ? 426 : 300;
  execFileSync('ffmpeg', ['-y', '-i', path.join(sheetDir, 'f_%02d.png'), '-vf', `scale=${tileW}:-1,tile=3x2`, '-frames:v', '1', sheetOut], { stdio: 'ignore' });
  fs.rmSync(sheetDir, { recursive: true, force: true });

  const meanMad = mads.reduce((a, b) => a + b, 0) / Math.max(1, mads.length);
  return {
    file: path.relative(ROOT, outMp4),
    ...ffprobeMeta(outMp4),
    poster: { file: path.relative(ROOT, posterOut), sha256: sha256File(posterOut), bytes: fs.statSync(posterOut).size },
    contactSheet: path.relative(ROOT, sheetOut),
    measuredMotion: {
      meanPixelMad: Number(meanMad.toFixed(3)),
      maxPixelMad: Number(Math.max(...mads, 0).toFixed(3)),
      movingFramesPct: Number(((mads.filter((v) => v > 0.25).length / Math.max(1, mads.length)) * 100).toFixed(1))
    }
  };
}

const audioPath = path.join(OUT_DIR, `${cfg.prefix}-48khz-stereo.wav`);
const audioMeta = cfg.synth(audioPath, cfg.durationSec);

const browser = await chromium.launch({ headless: true });
try {
  const vertical9x16 = await renderCut(browser, {
    label: '9x16', width: 720, height: 1280, audioPath,
    outMp4: path.join(OUT_DIR, `${cfg.prefix}-9x16.mp4`),
    posterOut: path.join(OUT_DIR, `${cfg.prefix}-poster-9x16.png`),
    sheetOut: path.join(OUT_DIR, `${cfg.prefix}-contact-9x16.png`)
  });
  const wide16x9 = await renderCut(browser, {
    label: '16x9', width: 1280, height: 720, audioPath,
    outMp4: path.join(OUT_DIR, `${cfg.prefix}-16x9.mp4`),
    posterOut: path.join(OUT_DIR, `${cfg.prefix}-poster-16x9.png`),
    sheetOut: path.join(OUT_DIR, `${cfg.prefix}-contact-16x9.png`)
  });
  const manifest = {
    schema: 'dreamnet.words-cinema-cloud.v1',
    film,
    durationSec: cfg.durationSec,
    renderedAt: new Date().toISOString(),
    spendUsd: 0,
    audio: { ...audioMeta, outPath: path.relative(ROOT, audioPath) },
    cuts: { vertical9x16, wide16x9 }
  };
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest, null, 2));
} finally {
  await browser.close();
}
