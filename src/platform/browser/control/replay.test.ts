import { describe, expect, it } from '@jest/globals';
import { recordingOf, RESULTS } from '../../../../test/helpers/runFixtures';
import { CAPTION_TICS, CREDITS_TICS, RESULTS_TICS, TITLE_TICS } from '../../../agent/config/limits';
import type { Recording } from '../../../agent/recording';
import { LiveView } from './live';
import { type Ending, LINGER, MELT_TICS, Replay, type ReplayGame } from './replay';

const ENDING: Ending = { results: RESULTS, agent: { model: 'Opus 5.6', effort: null } };
/** How long it goes on after the game, or the results. */
const CLOSE = MELT_TICS + CREDITS_TICS;
const FILM = new Blob(['film']);

/** A replay on stand-ins, and what they were asked to do. */
function open(recording: Recording, ending: Ending | null = null, titled = false) {
  const log: string[] = [];
  let tics = 0;
  const game = { tick: () => void tics++, hash: () => tics, game: {} } as unknown as ReplayGame; // the sound is a stand-in too, so nothing looks inside
  const view = new LiveView<ReplayGame>(() => game);
  view.replay(recording);
  const note = (word: string) => () => void log.push(word);
  const replay = new Replay(recording, view, { tick: (_, moved) => void log.push(moved ? 'heard' : 'music'), pause: note('sound pause'), resume: note('sound resume'), close: note('sound close') }, {
    draw: note('draw'), pause: note('film pause'), resume: note('film resume'), cancel: note('film cancel'),
    finish: async () => { log.push('film finish'); return FILM; },
  }, ending, titled);
  const run = (n: number): void => {
    for (let i = 0; i < n; i++) replay.tick();
  };
  return { replay, log, run, view };
}
/** `recordingOf`, with other last words. */
const saying = (tics: number, comments: Recording['comments']): Recording => ({ ...recordingOf(1, tics), comments });

describe('Replay', () => {
  it('plays to the end, lingers, and hands over the film', async () => {
    const { replay, log, run, view } = open(saying(5, []));
    run(5);
    expect(view.backlog).toBe(0);
    run(LINGER + CLOSE - 1);
    expect(replay.over).toBe(false);
    run(1);
    expect(replay.over).toBe(true);
    await replay.finished;
    expect(replay.film).toBe(FILM);
    // The last tic's sounds are heard once, not again and again as it lingers. The film is finished while there's still sound to film.
    expect(log).toEqual([...Array<string>(5).fill('heard'), ...Array<string>(LINGER + CLOSE).fill('music'), 'film finish', 'sound close']);
    run(10);
    expect(log.at(-1)).toBe('sound close');
  });

  it('knows how far along it is, and how long is left', async () => {
    const { replay, run } = open(saying(LINGER + CLOSE, [])); // so, half of it is the game
    expect(replay).toMatchObject({ progress: 0, ticsLeft: 2 * (LINGER + CLOSE), filming: true });
    run(LINGER + CLOSE);
    expect(replay).toMatchObject({ progress: 0.5, ticsLeft: LINGER + CLOSE });
    run(LINGER + CLOSE);
    expect(replay).toMatchObject({ progress: 1, ticsLeft: 0, filming: true }); // it's being finished off
    await replay.finished;
    expect(replay.filming).toBe(false);
  });

  it('waits for the last words to be read', () => {
    const { replay, run } = open(saying(5, [{ tic: 5, text: 'the end' }]));
    run(5 + CAPTION_TICS - 1);
    expect(replay.scene).toBe('game');
    run(1);
    expect(replay.scene).toBe('credits');
  });

  it('ends on the results, if there are any: after the last picture and the last words', async () => {
    const { replay, run, log } = open(saying(5, [{ tic: 5, text: 'the end' }]), ENDING);
    expect(replay.ticsLeft).toBe(5 + LINGER + MELT_TICS + RESULTS_TICS + CLOSE);
    run(5 + CAPTION_TICS - 1);
    expect(replay.scene).toBe('game');
    run(1);
    expect(replay).toMatchObject({ scene: 'results', from: 'game', over: false, ticsLeft: MELT_TICS + RESULTS_TICS + CLOSE });
    run(MELT_TICS);
    expect(replay).toMatchObject({ scene: 'results', from: null, ending: ENDING, ticsLeft: RESULTS_TICS + CLOSE });
    replay.draw();
    expect(log.at(-1)).toBe('draw'); // it's in the film
    run(RESULTS_TICS - 1);
    expect(replay).toMatchObject({ scene: 'results', from: null });
    run(1);
    expect(replay).toMatchObject({ scene: 'credits', from: 'results' });
    run(CLOSE - 1);
    expect(replay).toMatchObject({ scene: 'credits', from: null, over: false });
    run(1);
    expect(replay).toMatchObject({ scene: 'game', over: true, progress: 1 }); // the last picture, behind the end screen
    await replay.finished;
    expect(replay.film).toBe(FILM);
  });

  it('opens on the title, which melts into the game: that waits, and so does what’s said', () => {
    const { replay, run, view, log } = open(saying(5, [{ tic: 0, text: 'hello' }]), null, true);
    const said = view.captions.shown;
    expect(replay).toMatchObject({ scene: 'title', from: null, progress: 0 });
    run(TITLE_TICS - 1);
    expect(replay).toMatchObject({ scene: 'title', from: null });
    run(1);
    expect(replay).toMatchObject({ scene: 'game', from: 'title' });
    expect(replay.fallen).toHaveLength(160);
    run(MELT_TICS - 1);
    expect(replay.from).toBe('title');
    expect(view).toMatchObject({ backlog: 5 });
    expect(view.captions.shown).toEqual(said);
    run(1);
    expect(replay).toMatchObject({ scene: 'game', from: null, ticsLeft: 5 + LINGER + CLOSE });
    expect(new Set(log)).toEqual(new Set(['music'])); // the level's, from the start
    run(1);
    expect(view.backlog).toBe(4);
  });

  it('goes on without sound if the sound breaks, and says so', async () => {
    const { view } = open(saying(3, []));
    const warn = console.warn;
    console.warn = () => {};
    const broken = { tick: () => { throw new Error('no speakers'); }, pause: () => {}, resume: () => {}, close: () => {} };
    const replay = new Replay(saying(3, []), view, broken, null);
    expect(replay.silent).toBe(false);
    for (let i = 0; i < 3 + LINGER + CLOSE; i++) replay.tick();
    console.warn = warn;
    expect(replay).toMatchObject({ over: true, silent: true });
  });

  it('while the tab is hidden, both the sound and the film wait', () => {
    const { replay, log } = open(saying(5, []));
    replay.pause();
    replay.resume();
    expect(log).toEqual(['film pause', 'sound pause', 'sound resume', 'film resume']);
  });

  it('closed early, throws the film away', async () => {
    const { replay, log, run } = open(saying(5, []));
    run(2);
    replay.close();
    replay.close();
    run(2);
    expect(log).toEqual(['heard', 'heard', 'film cancel', 'sound close']);
    expect(replay.film).toBeNull();
  });

  it('closed after it’s over, there’s nothing left to close', async () => {
    const { replay, log, run } = open(saying(1, []));
    run(1 + LINGER + CLOSE);
    await replay.finished;
    const before = log.length;
    replay.close();
    expect(log).toHaveLength(before);
  });

  it('with no sound and no film, still plays', async () => {
    const view = open(saying(3, [])).view;
    const replay = new Replay(saying(3, []), view, null, null);
    for (let i = 0; i < 3 + LINGER + CLOSE; i++) replay.tick();
    await replay.finished;
    expect(replay).toMatchObject({ over: true, film: null, filming: false });
  });
});
