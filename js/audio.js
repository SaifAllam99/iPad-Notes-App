// Records audio from the microphone. Everything stays on the device.
export class Recorder {
  constructor() { this.rec = null; this.stream = null; this.chunks = []; this.startTime = 0; }

  get active() { return !!this.rec; }
  get elapsed() { return this.rec ? (Date.now() - this.startTime) / 1000 : 0; }

  async start() {
    if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('Recording is not supported here');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.mime = this.rec.mimeType || mime || 'audio/mp4';
    this.chunks = [];
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.rec.start(1000);
    this.startTime = Date.now();
  }

  stop() {
    return new Promise((resolve) => {
      const rec = this.rec;
      if (!rec) { resolve(null); return; }
      const duration = (Date.now() - this.startTime) / 1000;
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mime });
        this.stream.getTracks().forEach((t) => t.stop());
        this.rec = null; this.stream = null; this.chunks = [];
        resolve({ blob, mimeType: this.mime, startTime: this.startTime, duration });
      };
      rec.stop();
    });
  }
}
