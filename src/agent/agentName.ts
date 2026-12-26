// Who's playing: the model, and how hard it's set to think. Nothing in MCP
// says either. The agent may know, and the user does.

/** Null is not known. */
export interface AgentName {
  readonly model: string | null;
  /** How hard the model is set to think, as its program puts it: "low", "high". */
  readonly effort: string | null;
}

export const NOBODY: AgentName = { model: null, effort: null };

/** The longest either can be. The rest is cut. */
const LONGEST = 40;
/** A Claude model, in any of the ways it's written: claude-opus-5-6-20261001, Claude Opus 5.6. */
const CLAUDE = /\b(opus|sonnet|haiku|fable)[- ](\d+)(?:[-.](\d{1,2})(?!\d))?/i;
/** What an agent says when it can't. */
const NO_IDEA = /unknown|don.?t know|not (sure|known)|n\/a/i;

/** On one line, and not too long; null for nothing. */
const tidy = (text = ''): string | null => (NO_IDEA.test(text) ? null : text.replace(/\s+/g, ' ').trim().slice(0, LONGEST) || null);

function modelName(text: string): string {
  const [, family, major, minor] = CLAUDE.exec(text) ?? [];
  return family ? `${family[0]!.toUpperCase()}${family.slice(1).toLowerCase()} ${major}${minor ? `.${minor}` : ''}` : text;
}

/** What was said, tidied, so that one agent always has the same name. */
export function agentName({ model, effort }: { model?: string; effort?: string }): AgentName {
  const name = tidy(model);
  return { model: name && modelName(name), effort: tidy(effort)?.toLowerCase().replace(/ effort$/, '') ?? null };
}

/** "Opus 5.6, high effort". */
export const agentText = ({ model, effort }: AgentName): string => `${model ?? 'Unknown agent'}${effort ? `, ${effort} effort` : ''}`;
