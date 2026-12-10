/**
 * Short stamp when a member clicks 已击杀.
 * Synthesized so it plays without a separate audio file, and it follows
 * the same volume slider as the spawn sound.
 */

import { getSoundVolume } from "@/lib/sound/volume";

let ctx: AudioContext | null = null;

function audioContext() {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  return ctx;
}

export async function playBossKillSound() {
  const volume = getSoundVolume();
  if (volume <= 0) return;
  const audio = audioContext();
  if (!audio) return;
  if (audio.state === "suspended") {
    try {
      await audio.resume();
    } catch {
      return;
    }
  }
  const now = audio.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, index) => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = index === 3 ? "sine" : "triangle";
    osc.frequency.value = freq;
    const start = now + index * 0.055;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.2 * volume, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(start);
    osc.stop(start + 0.34);
  });
}
