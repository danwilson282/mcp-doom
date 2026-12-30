// A game of the user's own, on the WAD they picked on the WebMCP page, which
// is in the browser's storage. It has nothing to do with the agent's game.
import markup from '../play/index.html?raw';
import { play } from '../play/playing';
import { openDatabase } from './database';
import { loadWad } from './savedWad';

const page = new DOMParser().parseFromString(markup, 'text/html');
document.head.append(...page.querySelectorAll('style'));
document.body.prepend(...page.querySelectorAll('body > :not(script)'));

await play(async () => {
  const saved = await loadWad(await openDatabase());
  if (!saved) throw new Error('There’s no game file yet. Pick one on the game’s page first, then reload this one.');
  return saved;
});
