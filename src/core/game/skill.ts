// Skill levels (doomdef.h `skill_t`): how hard the game is. What
// skill changes, and where:
//
// - which map things spawn: easy, medium or hard's (spawn.ts);
// - the easiest: half damage to the player, and double ammo (interaction.ts);
// - nightmare: double ammo; monsters attack without waiting (enemy.ts), have
//   no reaction time and come back from the dead (spawn.ts, mobjMove.ts), and
//   some are faster (fast.ts).

/** I'm too young to die. */
export const sk_baby = 0;
/** Hey, not too rough. */
export const sk_easy = 1;
/** Hurt me plenty: the default. */
export const sk_medium = 2;
/** Ultra-violence. */
export const sk_hard = 3;
/** Nightmare! */
export const sk_nightmare = 4;

export type Skill = typeof sk_baby | typeof sk_easy | typeof sk_medium | typeof sk_hard | typeof sk_nightmare;

/** All five, easiest first. */
export const SKILLS: readonly Skill[] = [sk_baby, sk_easy, sk_medium, sk_hard, sk_nightmare];
