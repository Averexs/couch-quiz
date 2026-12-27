import * as sound from './sound.js';

const $ = (id) => document.getElementById(id);
const report = () => { $('r1').textContent = `Browser says: ${sound.status()}`; };
sound.init(report);
$('one').onclick = () => {
  if (sound.status() === 'running') sound.chime(); else sound.unlock(); // Unlocking plays the tune
  setTimeout(report, 500);
};

// The same tune as an ordinary WAV file, built here and played like any other media.
function wav() {
  const rate = 22050;
  const notes = [392, 523.25, 659.25, 1046.5];
  const n = Math.round(rate * 1.4);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const k = Math.min(3, Math.floor(t / 0.2));
    const since = t - k * 0.2;
    v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * notes[k] * t) * Math.exp(-since * 4) * Math.min(1, since * 200) * 22000, true);
  }
  return URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }));
}
const audio = new Audio(wav());
$('two').onclick = async () => {
  audio.currentTime = 0;
  try { await audio.play(); $('r2').textContent = 'Browser says: playing'; } catch (e) { $('r2').textContent = `Browser says: ${e.name}`; }
};
$('ua').textContent = navigator.userAgent;
