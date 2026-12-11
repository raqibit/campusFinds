export type AlertSound = "off" | "recovery" | "recovery-and-reports";

const key = (id: string) => `campusfind.alert-sound.${id}`;
const settings = new Map<string, AlertSound>();
let player: AudioContext | undefined;

export function getAlertSound(id: string): AlertSound {
  if (typeof window === "undefined") return "off";
  try {
    const value = localStorage.getItem(key(id));
    return value === "recovery" || value === "recovery-and-reports" ? value : "off";
  } catch { return settings.get(id) ?? "off"; }
}

export function setAlertSound(id: string, value: AlertSound) {
  settings.set(id, value);
  try { localStorage.setItem(key(id), value); } catch { /* Keep the selection for this tab. */ }
}

export async function enableAlertAudio() {
  try {
    player ??= new AudioContext();
    if (player.state === "suspended") await player.resume();
    return player.state === "running";
  } catch { return false; }
}

export function playAlertChime() {
  if (!player || player.state !== "running") return false;
  const context = player;
  const now = context.currentTime;
  [660, 880].forEach((frequency, index) => {
    const at = now + index * 0.115;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.001, at);
    volume.gain.exponentialRampToValueAtTime(0.075, at + 0.018);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
    tone.connect(volume).connect(context.destination);
    tone.start(at);
    tone.stop(at + 0.19);
  });
  return true;
}
