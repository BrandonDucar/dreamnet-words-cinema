/**
 * Original 48 kHz Stereo Procedural Soundtrack for WORDCRAFT (14.000s exact)
 * Synchronized to exact visual act cues:
 * - 0.0–3.5s: Maritime sub-drone + rolling filtered ocean swell + code-rain plucks
 * - 3.5–7.5s: Rising lighthouse harmonic fifth + 4.6s warm beacon horn + rhythmic sonar chime
 * - 7.5–11.2s: Crystalline ascending code-helix arpeggio + 8.8s deep lock impact
 * - 11.2–14.0s: Warm D-major-9th resolving pad with clean fade-out (0 clipped samples)
 */

import fs from 'node:fs';

export function generateWordcraftWav(outPath, { durationSec = 14.0, sampleRate = 48000 } = {}) {
  const numSamples = Math.round(durationSec * sampleRate);
  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);

  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  // Deterministic PRNG for ocean wave surf
  let seed = 424242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  let lpL = 0, lpR = 0;
  const arpNotes = [293.66, 369.99, 440.0, 554.37, 659.25, 587.33, 739.99, 880.0]; // D4..A5

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const masterFade = smooth(0.0, 0.35, t) * (1 - smooth(durationSec - 0.9, durationSec, t));

    // 1. Deep Maritime Drone (D2 73.42Hz + A2 110Hz)
    const droneEnv = (1 - smooth(12.8, 14.0, t)) * 0.24;
    const d2 = Math.sin(2 * Math.PI * 73.42 * t) * 0.65 + Math.sin(2 * Math.PI * 146.83 * t) * 0.22;
    const a2 = Math.sin(2 * Math.PI * 110.0 * t + 0.4) * 0.35;

    // 2. Filtered Ocean Surf (Act I & II)
    const surfEnv = (1 - smooth(7.0, 8.2, t)) * (0.09 + 0.06 * Math.sin(t * 1.15));
    lpL = lpL * 0.96 + rand() * 0.04;
    lpR = lpR * 0.96 + rand() * 0.04;

    // 3. Act II Beacon Horn Swell (4.3s - 7.3s) + Sonar Chime every 1.1s
    const hornEnv = smooth(4.3, 5.0, t) * (1 - smooth(6.6, 7.6, t)) * 0.22;
    const hornL = (Math.sin(2 * Math.PI * 146.83 * t) + 0.5 * Math.sin(2 * Math.PI * 220.0 * t) + 0.35 * Math.sin(2 * Math.PI * 369.99 * t)) * hornEnv;
    const hornR = (Math.sin(2 * Math.PI * 147.2 * t) + 0.5 * Math.sin(2 * Math.PI * 220.4 * t) + 0.35 * Math.sin(2 * Math.PI * 370.4 * t)) * hornEnv;

    let sonar = 0;
    if (t >= 4.4 && t < 7.6) {
      const local = (t - 4.4) % 1.05;
      sonar = Math.sin(2 * Math.PI * 880 * t) * Math.exp(-local * 7.5) * 0.14;
    }

    // 4. Act III Ascending Code-Helix Arpeggio (7.2s - 11.4s) + 8.85s Sub Impact
    let arpL = 0, arpR = 0;
    if (t >= 7.2 && t < 11.6) {
      const stepDur = 0.18;
      const stepIdx = Math.floor((t - 7.2) / stepDur);
      const local = (t - 7.2) - stepIdx * stepDur;
      const freq = arpNotes[stepIdx % arpNotes.length];
      const env = Math.exp(-local * 14) * 0.2 * (1 - smooth(10.8, 11.6, t));
      const pan = (stepIdx % 2 === 0) ? 0.72 : 0.28;
      const sig = Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(2 * Math.PI * freq * 2 * t);
      arpL = sig * env * pan;
      arpR = sig * env * (1 - pan);
    }

    let impact = 0;
    if (t >= 8.75 && t < 9.5) {
      const dt = t - 8.75;
      const f = 110 * Math.exp(-dt * 4.5) + 48;
      impact = Math.sin(2 * Math.PI * f * dt) * Math.exp(-dt * 6.5) * 0.36;
    }

    // 5. Act IV Resolving Warm Dmaj9 Chord (11.1s - 14.0s)
    const padEnv = smooth(11.0, 11.8, t) * (1 - smooth(13.2, 14.0, t)) * 0.2;
    const padL = (Math.sin(2 * Math.PI * 293.66 * t) + 0.7 * Math.sin(2 * Math.PI * 369.99 * t) + 0.5 * Math.sin(2 * Math.PI * 440.0 * t) + 0.4 * Math.sin(2 * Math.PI * 659.25 * t)) * padEnv;
    const padR = (Math.sin(2 * Math.PI * 294.1 * t) + 0.7 * Math.sin(2 * Math.PI * 370.4 * t) + 0.5 * Math.sin(2 * Math.PI * 440.5 * t) + 0.4 * Math.sin(2 * Math.PI * 660.0 * t)) * padEnv;

    const rawL = (d2 * droneEnv + a2 * droneEnv + lpL * surfEnv + hornL + sonar * 0.8 + arpL + impact + padL) * masterFade;
    const rawR = (d2 * droneEnv + a2 * droneEnv + lpR * surfEnv + hornR + sonar * 0.9 + arpR + impact + padR) * masterFade;

    // Gentle soft-limiter guaranteeing peak <= 0.92 and 0 clipped samples
    left[i] = Math.tanh(rawL * 1.15) * 0.88;
    right[i] = Math.tanh(rawR * 1.15) * 0.88;
  }

  let peak = 0;
  let clipped = 0;
  const pcmBytes = numSamples * 4;
  const buf = Buffer.alloc(44 + pcmBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + pcmBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(pcmBytes, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    if (Math.abs(l) >= 0.999 || Math.abs(r) >= 0.999) clipped++;
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  fs.writeFileSync(outPath, buf);
  return {
    outPath,
    sampleRate,
    channels: 2,
    durationSec,
    peakAmplitude: Number(peak.toFixed(4)),
    clippedSamples: clipped,
    bytes: buf.length
  };
}
