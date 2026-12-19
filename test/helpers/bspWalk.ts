import { isSubsector, subsectorNum } from '../../src/core/map/loadBsp';
import type { Level } from '../../src/core/map/Level';

/**
 * The subsector numbers reached by walking the BSP tree from the root
 * (the last node), right child first. A well-formed tree reaches every
 * subsector exactly once.
 */
export function leavesFromRoot(level: Level): number[] {
  const leaves: number[] = [];
  const walk = (child: number): void => {
    if (isSubsector(child)) {
      leaves.push(subsectorNum(child));
      return;
    }
    const node = level.nodes[child]!;
    walk(node.children[0]);
    walk(node.children[1]);
  };
  walk(level.nodes.length - 1);
  return leaves;
}
