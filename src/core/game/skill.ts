// Skill levels (doomdef.h `skill_t`): how hard the game is. Lesson 35a uses
// them to pick which map things spawn; the rest of what skill changes
// (damage, ammo, monster speed, respawning) comes with Lesson 48b.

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
