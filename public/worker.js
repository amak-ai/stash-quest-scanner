import { Library, Scanner } from './library.js';

let scanner, canvas, ctx, timer;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      scanner = new Scanner(new Library(data.items, new Uint8Array(data.prints)));
      self.postMessage({ type: 'ready' });
    } catch (e) { self.postMessage({ type: 'error', message: e.message }); }
  } else if (data.type === 'rate') {
    // timers in the page are slowed down while the game covers it; worker timers are not
    clearInterval(timer);
    if (data.fps) timer = setInterval(() => self.postMessage({ type: 'tick' }), 1000 / data.fps);
  } else if (data.type === 'frame') {
    // errors in an async function do not reach worker.onerror, and the page would wait for an answer forever
    try { scanFrame(data); } catch (e) { self.postMessage({ type: 'failed', message: e.message }); }
  }
};

function scanFrame(data) {
  const src = data.frame, W = src.displayWidth || src.width, H = src.displayHeight || src.height;
  if (!canvas || canvas.width !== W || canvas.height !== H) {
    canvas = new OffscreenCanvas(W, H);
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  }
  ctx.drawImage(src, 0, 0, W, H);
  src.close();
  self.postMessage({ type: 'result', W, H, still: data.still, ...scanner.scan(ctx.getImageData(0, 0, W, H).data, W, H) });
}
