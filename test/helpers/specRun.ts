import { applyLoadout, type Loadout } from '../../src/agent/loadout';
import { type Playable, Run } from '../../src/agent/run';
import { Game, type Skill, sk_medium } from '../../src/core/game';
import type { MapSpec } from './mapBuilder';
import { specLevels } from './specLevels';

/** An agent's run on a made-up map, with nothing to draw. */
export function specRun(spec: MapSpec, loadout: Loadout, skill: Skill = sk_medium): Run {
  const start = (): Game => {
    const game = new Game();
    game.levels = specLevels({ MAP01: spec, MAP02: spec });
    game.initNew(skill, 'MAP01');
    applyLoadout(game, loadout);
    return game;
  };
  let game = start();
  const playable: Playable = {
    get game() {
      return game;
    },
    tick: (cmd) => game.tick(cmd),
    restart: () => {
      game = start();
    },
  };
  return new Run(playable);
}
