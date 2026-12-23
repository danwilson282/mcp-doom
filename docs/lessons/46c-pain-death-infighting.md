# Lesson 46c: Pain, death & infighting

**Goal:** Monsters flinch, die properly (scream, fall, gib, leave a corpse you can walk over) and turn on whoever hurts them.
**Branch:** lesson/46c-pain-death-infighting · **Date:** 2026-12-23

## Observable outcome

On freedoom2 MAP01 the player stands at (1168, 784) and does nothing. A zombie and a shotgunner come at them. On tic 113 the zombie fires at the player, but the shotgunner has walked into the way. The shotgunner turns on the zombie, the zombie turns on the shotgunner, and on tic 224 the zombie wins. Then it comes back for the player.

An e2e spec (`npm run test:e2e -- infighting`) plays the scene in Node and in the browser, checks they agree on every monster, its target and the frame, and saves screenshots of the fight.

## In plain English

Until now a monster only ever had one enemy: you. Shoot it in the back while it slept and it didn't even wake up. And when it died, its body still blocked the way like an invisible post. This lesson fixes both. A monster that gets hurt now remembers *who* hurt it and goes after them for a while, whoever they are. That "whoever" is the fun part: if a zombie's bullet, meant for you, hits an imp instead, the imp turns round and attacks the zombie. Think of a bar brawl started by one badly aimed punch. Nobody wrote a "monsters fight each other" feature; it falls out of one simple rule.

## Key concepts

- **Retargeting**: when something with a known attacker is hurt and survives, its `target` becomes that attacker. A sleeping monster wakes up at the same moment.
- **`threshold`**: a grudge timer. It's set to 100 (`BASETHRESHOLD`) on retargeting and counts down once per `A_Chase` call. While it's above 0, being hurt by someone else doesn't change the target, so a monster doesn't spin between attackers.
- **Infighting**: what you get when the attacker is another monster. There's no code for it by name.
- **`A_Pain`, `A_Scream`, `A_XScream`**: sound actions on the flinch and death frames. The sounds come in Lesson 53, but some screams are picked by a dice roll, and that roll matters now.
- **`A_Fall`**: partway through the death animation the body stops being solid, so you can walk over the corpse.
- **The killer**: `P_KillMobj` is told who did it, so the kill can be counted.

## The problem

A 1993 level could hold a hundred monsters, with no CPU to spare for teams, alliances or threat assessment. One pointer (`target`) and one counter (`threshold`) per monster give believable grudges for a few instructions per hit.

## The idea

```mermaid
flowchart TD
  H["damageMobj(target, damage, inflictor, source)"] --> D{"health ≤ 0?"}
  D -- yes --> K["killMobj(source, target)<br/>count the kill, death state"]
  D -- no --> P{"P_Random < painchance?"}
  P -- yes --> F["pain state, MF_JUSTHIT"]
  P -- no --> W
  F --> W["reactiontime = 0"]
  W --> T{"no grudge (threshold 0), or arch-vile?<br/>source exists, isn't itself,<br/>isn't an arch-vile?"}
  T -- no --> E["keep its current target"]
  T -- yes --> R["target = source<br/>threshold = 100"]
  R --> S{"still in its spawn state?"}
  S -- yes --> SEE["wake: go to its see state"]
```

```mermaid
stateDiagram-v2
  [*] --> Asleep
  Asleep --> Chasing: sees or hears a player
  Asleep --> Grudge: hurt by someone
  Chasing --> Grudge: hurt by someone (target = them, threshold = 100)
  Grudge --> Grudge: hurt by another (ignored)
  Grudge --> Chasing: threshold runs out (same target, but can be swayed)
  Grudge --> Looking: target dies (threshold = 0)
  Chasing --> Looking: target dies
  Looking --> Chasing: a player in sight
  Looking --> Asleep: nobody
```

## Plan

- [x] `Mobj.threshold` and the retarget in `damageMobj`: grudge, waking, the arch-vile exception
- [x] `A_Chase` counts the grudge down (and, in a netgame, looks for a better target); `A_Look` clears it
- [x] `killMobj` with a killer: `killcount`
- [x] `A_Pain`, `A_Scream`, `A_XScream`, `A_Fall`: the scream's roll, and corpses you can walk over
- [x] Infighting: one monster's stray shot starts a fight; MAP01 e2e spec, hashes and screenshots

## What we built

### `src/core/sim/interaction.ts` (tests: `interaction.test.ts`)

**The grudge**, the end of `damageMobj`. If a hit doesn't kill, the victim goes after whoever is to blame:

```ts
if ((!target.threshold || target.type === MT_VILE) && source && source !== target && source.type !== MT_VILE) {
  target.target = source;
  target.threshold = BASETHRESHOLD; // 100
  if (target.state === target.info.spawnstate && target.info.seestate !== S_NULL) {
    setMobjState(target, target.info.seestate); // it was asleep: wake up
  }
}
```

`source` is the shooter, not the bullet or rocket (that's `inflictor`). Nothing here asks whether it's a player, and that's the whole of infighting.

**The killer**, a new last argument of `killMobj`. A dead monster adds 1 to the `killcount` of the player who killed it. In single player every other monster death counts for player 1 too.

### `src/core/sim/enemy.ts` (tests: `enemy.test.ts`)

- **`A_Chase`** wears the grudge down: 1 a call, or straight to 0 if the enemy is dead. In a netgame, with no grudge and the target out of sight, it looks for a player it can see.
- **`A_Look`** clears `threshold`.
- **`A_Fall`** takes MF_SOLID off, a few frames into the death animation: from then on the corpse can be walked over.
- **`A_Scream`** rolls P_Random for the monsters whose scream comes from a set (zombies: one of 3, imps: one of 2). The sound itself is Lesson 53's.
- **`A_Pain`**, **`A_XScream`**: only a sound, so empty for now. They're off the stub list because no sim behaviour is missing.
- **`monsterStatus`** (the debug hook's `monsters()`) now also says who each monster is after.

### Smaller changes

- `Mobj.threshold`, `Player.killcount` (also in `playerStats`), and `netgame` joins `MobjWorld`.
- `actions.ts`: the four actions leave `STUBBED_ACTIONS`.

### `e2e/infighting.spec.ts` (new)

The scene above, in Node and in the browser, at tics 112, 113, 221, 224 and 245.

## Gotchas & vanilla quirks

- **The killing blow sets no grudge.** `P_DamageMobj` returns as soon as the target dies. It matters for barrels: a barrel's `target` is who gets the blame for its blast. Destroy one in a single hit and nobody does, so monsters caught in it don't turn on you. Damage it first and they do.
- **Waking runs `A_Chase` inside the hit.** Going to the see state runs its action at once, so a woken monster's `threshold` is already 99 when `damageMobj` returns, and one hurt at arm's length can start its attack in the same tic.
- **`// VANILLA QUIRK:` "asleep" means the first idle frame only.** The check is `state === spawnstate`. A monster hit on its second idle frame that doesn't flinch gets its target but keeps standing there until its next `A_Look`, which in turn only wakes it for a player or a noise.
- **The grudge outlasts the timer.** At `threshold` 0 a monster doesn't go back to the player. It only becomes *willing* to switch if somebody else hurts it. In single player it hunts its enemy until one of them dies.
- **Same species, different rules for bullets and fireballs.** An imp's fireball never hurts another imp (Lesson 43a's `missileHits`), but bullets have no such check, so zombies do fight zombies.
- **Arch-viles are exempt.** Nobody turns on one, and one switches target on every hit.
- **A dying body still blocks.** It stops being shootable at once but stays solid until `A_Fall`, 10 or so tics later for a zombie.
- **Testing trap:** `expect(mobj).toBe(otherMobj)` hangs Jest *when it fails*. It tries to print both mobjs, and each one links to the whole world. The new tests compare with `===` instead.
- **Not built:** the player's death and armour (Lesson 47); lost souls, pain elementals and arch-viles (46d); the sounds (Lesson 53).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/interaction.ts#damageMobj`, `killMobj` | `P_DamageMobj`, `P_KillMobj` (p_inter.c) |
| `src/core/sim/enemy.ts#A_Pain`, `A_Scream`, `A_XScream`, `A_Fall` | same names (p_enemy.c) |
| `src/core/sim/enemy.ts#A_Chase`, `A_Look` (the `threshold` parts) | `A_Chase`, `A_Look` (p_enemy.c) |
| `Player.killcount` | `player_t.killcount` (d_player.h) |
| `Mobj.threshold`; `BASETHRESHOLD` | `mobj_t.threshold`; `BASETHRESHOLD` (p_local.h) |

## Try it

```sh
npm test -- src/core/sim/interaction.test.ts  # the grudge, the killer
npm test -- src/core/sim/enemy.test.ts        # it wears off, screams, corpses, a fight
npm run test:e2e -- infighting                # MAP01: the fight, Node vs browser
```

The spec prints the story (tics run, then each one's state, health and target):

```
112 before  zombie S_POSS_ATK1  hp 20 → MT_PLAYER      shotgunner S_SPOS_RUN3  hp 30 → MT_PLAYER
113 stray   zombie S_POSS_ATK2  hp 20 → MT_PLAYER      shotgunner S_SPOS_PAIN  hp 15 → MT_POSSESSED
221 fight   zombie S_POSS_ATK1  hp  8 → MT_SHOTGUY     shotgunner S_SPOS_RUN5  hp 15 → MT_POSSESSED
224 kill    zombie S_POSS_ATK2  hp  8 → MT_SHOTGUY     shotgunner S_SPOS_DIE1  hp  0 → MT_POSSESSED
245 over    zombie S_POSS_RUN2  hp  8 → MT_PLAYER      shotgunner S_SPOS_DIE5  hp  0 → MT_POSSESSED
```

In the browser (`npm run dev -- --open '/?paused=1&view=3d'`), run this in the console, then watch without touching anything:

```js
__mcpDoom.setPlayer(1168, 784, 0x64000000); __mcpDoom.resume()
```

Tic 221: the zombie aims at the shotgunner, not at you:

![A zombie aiming at a shotgunner](img/46c-infighting-fight.png)

Tic 224: it fires, and the shotgunner dies:

![The zombie's shot kills the shotgunner](img/46c-infighting-kill.png)

## Quiz (optional)

1. Search the code and you'll find no function called "infight". Where does infighting come from?
   <details><summary>Answer</summary>From `damageMobj` setting `target = source` without asking what `source` is. All the chase and attack code works on `target`, whatever it is, so a monster blamed for a hit gets hunted exactly as a player would.</details>
2. What would a big fight look like without `threshold`?
   <details><summary>Answer</summary>Every hit would change the victim's target. A monster caught between two attackers would keep turning from one to the other and rarely finish an attack. The grudge makes it commit to one enemy for 100 chase steps.</details>
3. A monster's `threshold` has run down to 0, and you're standing in plain view. In single player, does it come back to you?
   <details><summary>Answer</summary>No. 0 only means the next one to hurt it becomes its target. It stays on its current enemy until that enemy dies (then `lookForPlayers` finds you) or until you shoot it. Only in a netgame does it look for a player by itself, and then only if its target is out of sight.</details>
4. There's no sound yet, so why does `A_Scream` already roll P_Random?
   <details><summary>Answer</summary>All sim randomness comes from one shared sequence. Vanilla uses up a number to pick a zombie's or an imp's scream. Skip it and every later roll (damage, aim, movement) would be one place off, and recorded demos would drift out of sync.</details>
5. You destroy a barrel next to an imp with one shotgun blast, and the imp survives. Does it turn on you because of the barrel? What if you'd chipped the barrel with a pistol first?
   <details><summary>Answer</summary>One blast: no. The killing blow returns before `target` is set, so the barrel's blast has no `source` and leaves no grudge (though the imp may well hear the shot). Chipped first: yes. The first hit set the barrel's `target` to you, `A_Explode` passes that on as the blast's `source`, and the imp comes for you.</details>

## Further reading

- linuxdoom-1.10 `p_inter.c` (`P_DamageMobj`, `P_KillMobj`) and `p_enemy.c` (`A_Pain`, `A_Scream`, `A_XScream`, `A_Fall`, `A_Chase`).
- Doom Wiki: [Monster infighting](https://doomwiki.org/wiki/Monster_infighting), [Pain chance](https://doomwiki.org/wiki/Pain_chance).
