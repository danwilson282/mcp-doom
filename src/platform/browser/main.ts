// Browser entry point: our equivalent of the original's i_main.c / i_video.c
// layer. It owns the canvas and the WAD bytes; core owns everything drawn.
import { Framebuffer } from '../../core/render/Framebuffer';
import { drawTestPattern } from '../../core/render/testPattern';
import { engineBanner } from '../../core/version';
import { listMaps, Wad } from '../../core/wad';
import { blit, buildPaletteLut, palette332 } from './blit';
import { installDebugHook, type WadSummary } from './debugHook';
import { fitCanvas } from './scale';

const DEFAULT_WAD = 'freedoom2.wad';

const canvas = document.querySelector<HTMLCanvasElement>('#screen')!;
const status = document.querySelector<HTMLElement>('#status')!;
const ctx = canvas.getContext('2d')!;

// --- The screen: core's framebuffer, and the RGBA image it's blitted into ---
const fb = new Framebuffer();
canvas.width = fb.width;
canvas.height = fb.height;
const image = ctx.createImageData(fb.width, fb.height);
const imageWords = new Uint32Array(image.data.buffer); // 1 word = 1 RGBA pixel
const lut = buildPaletteLut(palette332()); // stand-in until Lesson 12's PLAYPAL

/** Our I_FinishUpdate: indices → RGBA → canvas. */
function present(): void {
  blit(fb, lut, imageWords);
  ctx.putImageData(image, 0, 0);
}

/** Size the canvas element to the largest crisp, whole-number scale. */
function resize(): void {
  const fit = fitCanvas(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  canvas.style.width = `${fit.cssWidth}px`;
  canvas.style.height = `${fit.cssHeight}px`;
}

// --- The WAD: fetched from /wads/ by the dev server, or dropped onto the page ---
let wad: WadSummary | null = null;

function showStatus(text: string): void {
  status.textContent = `${engineBanner()} · ${text}`;
}

/** Hands the bytes to core. A bad file is reported, never thrown. */
function loadWad(name: string, buffer: ArrayBuffer): void {
  try {
    const parsed = Wad.fromBuffer(buffer);
    wad = { name, type: parsed.header.type, lumps: parsed.lumps.length, maps: listMaps(parsed) };
    const maps = `${wad.maps.length} map${wad.maps.length === 1 ? '' : 's'}`;
    showStatus(`${name} · ${wad.type} · ${wad.lumps} lumps · ${maps}`);
  } catch (err) {
    wad = null;
    showStatus(`${name}: not a WAD (${err instanceof Error ? err.message : String(err)})`);
  }
}

async function fetchWad(name: string): Promise<void> {
  const response = await fetch(`/wads/${encodeURIComponent(name)}`);
  // A missing file falls through to Vite's index.html (status 200), so check
  // the type: our wads/ middleware is the only thing serving octet-stream.
  if (!response.ok || response.headers.get('Content-Type') !== 'application/octet-stream') {
    showStatus(`no ${name} in wads/: drop a WAD onto the page`);
    return;
  }
  loadWad(name, await response.arrayBuffer());
}

document.body.addEventListener('dragover', (e) => e.preventDefault()); // allows dropping
document.body.addEventListener('drop', (e) => {
  e.preventDefault(); // otherwise the browser navigates to the file
  const file = e.dataTransfer?.files[0];
  if (file) void file.arrayBuffer().then((buffer) => loadWad(file.name, buffer));
});

// --- Start up ---
window.addEventListener('resize', resize);
resize();
drawTestPattern(fb);
present();

const ready = fetchWad(new URLSearchParams(location.search).get('wad') ?? DEFAULT_WAD);
installDebugHook({
  whenReady: () => ready,
  framebufferHash: () => fb.hash(),
  wad: () => wad,
});
