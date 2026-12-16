// Browser entry point: our equivalent of the original's i_main.c / i_video.c layer.
// For now it only proves the platform can import core. Lesson 11 adds the canvas.
import { engineBanner } from '../../core/version';

const app = document.querySelector<HTMLElement>('#app');
if (app) app.textContent = engineBanner();
