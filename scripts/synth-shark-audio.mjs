import fs from 'node:fs';
import path from 'node:path';

export function synthesizeSharkAudio(outPath, durationSec = 30.0) {
  const sampleRate = 48000;
  const channels = 2;
  const totalSamples = Math.round(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  // Deterministic LCG noise for underwater current & feeding thrash bubbles
  let noiseState = 13379001;
  function nextNoise() {
    noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
    return (noiseState / 2147483648) - 1.0;
  }

  // Two-pole lowpass state for deep hydrophone rumble + bandpass state for bubbles
  let lpL = 0, lpR = 0;
  let bubL = 0, bubR = 0;

  // Deep minor oceanic intervals: D1 (36.71), A1 (55.0), F2 (87.31), A2 (110.0), D3 (146.83)
  const droneFreqs = [36.71, 55.0, 73.42];

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;

    // Master fade-in / fade-out
    const masterEnv = smoothstep(0.0, 0.7, t) * (1 - smoothstep(durationSec - 0.8, durationSec, t));

    // 1. Continuous deep pelagic hydrophone ocean pressure rumble
    const nL = nextNoise();
    const nR = nextNoise();
    lpL += (nL - lpL) * 0.012;
    lpR += (nR - lpR) * 0.012;
    const swellMod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 0.22 * t);
    let sigL = lpL * 0.42 * swellMod;
    let sigR = lpR * 0.42 * swellMod;

    // 2. Ominous pulsing low brass/cello oceanic swell (Acts I-IV)
    const tension = smoothstep(1.0, 13.0, t) * (1 - smoothstep(25.0, 29.2, t) * 0.45);
    const pulseRate = t > 11.5 && t < 20.5 ? 1.85 : 0.72;
    const pulse = 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * pulseRate * t), 2.0);
    for (let f = 0; f < droneFreqs.length; f++) {
      const freq = droneFreqs[f];
      const detune = 1 + (f - 1) * 0.0022;
      const amp = (0.14 / (f + 1)) * tension * pulse;
      sigL += Math.sin(2 * Math.PI * freq * t) * amp;
      sigR += Math.sin(2 * Math.PI * freq * detune * t + 0.35) * amp;
    }

    // 3. Act III Feeding Strike Impact & Underwater Bubble Thrash Turbulence (12.8s -> 20.2s)
    const strikeEnv = smoothstep(12.9, 13.6, t) * (1 - smoothstep(18.5, 20.4, t));
    if (strikeEnv > 0.001) {
      // Heavy sub-bass bite impact at t=13.55s
      const dtImpact = t - 13.55;
      if (dtImpact > 0 && dtImpact < 2.2) {
        const impEnv = Math.exp(-dtImpact * 2.4);
        const dropFreq = 92 * Math.exp(-dtImpact * 1.8) + 28;
        const imp = Math.sin(2 * Math.PI * dropFreq * dtImpact) * impEnv * 0.42;
        sigL += imp;
        sigR += imp;
      }

      // Churning underwater bubble rush & lateral head-shake surge
      const thrashPulse = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.4 * t);
      bubL += (nL - bubL) * 0.14;
      bubR += (nR - bubR) * 0.14;
      const bubbleBurst = strikeEnv * (0.28 + 0.32 * thrashPulse);
      sigL += (bubL - lpL) * bubbleBurst;
      sigR += (bubR - lpR) * bubbleBurst;
    }

    // 4. Act IV-V Crystalline Underwater Sonar Ping & Majestic Reveal Chord (25.6s -> 30.0s)
    const sonarTriggers = [2.2, 8.6, 20.8, 25.8];
    for (const st of sonarTriggers) {
      const dt = t - st;
      if (dt > 0 && dt < 3.6) {
        const sEnv = Math.exp(-dt * 1.45) * smoothstep(0, 0.015, dt);
        const ping = Math.sin(2 * Math.PI * 587.33 * dt) * 0.095 + Math.sin(2 * Math.PI * 1174.66 * dt) * 0.032;
        sigL += ping * sEnv * 0.92;
        sigR += ping * sEnv * 1.08;
      }
    }

    const revealEnv = smoothstep(25.6, 26.8, t) * (1 - smoothstep(29.0, 30.0, t));
    if (revealEnv > 0.001) {
      // Warm deep D-minor-9 pad (D2, A2, F3, E4)
      const pad =
        Math.sin(2 * Math.PI * 73.42 * t) * 0.13 +
        Math.sin(2 * Math.PI * 110.0 * t) * 0.10 +
        Math.sin(2 * Math.PI * 174.61 * t) * 0.065 +
        Math.sin(2 * Math.PI * 329.63 * t) * 0.035;
      sigL += pad * revealEnv;
      sigR += pad * revealEnv * 0.97;
    }

    // Soft tanh limiter guaranteeing ZERO clipped samples
    left[i] = Math.tanh(sigL * masterEnv * 1.15) * 0.72;
    right[i] = Math.tanh(sigR * masterEnv * 1.15) * 0.72;
  }

  let peak = 0;
  let clippedSamples = 0;
  const pcm = Buffer.alloc(totalSamples * channels * 2);
  for (let i = 0; i < totalSamples; i++) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    if (Math.abs(l) >= 0.9999 || Math.abs(r) >= 0.9999) clippedSamples++;
    pcm.writeInt16LE(Math.round(clamp(l, -1, 1) * 32767), i * 4);
    pcm.writeInt16LE(Math.round(clamp(r, -1, 1) * 32767), i * 4 + 2);
  }

  // Write standard 44-byte RIFF/WAVE PCM header
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.concat([header, pcm]));

  return {
    outPath,
    sampleRate,
    channels,
    durationSec,
    peakAmplitude: Number(peak.toFixed(4)),
    clippedSamples,
    bytes: 44 + pcm.length
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const out = path.resolve('D:/DreamNet/repos/dreamnet-words-only-cinema/outputs/apex-shark-48khz-stereo.wav');
  console.log(JSON.stringify(synthesizeSharkAudio(out, 30.0), null, 2));
}
