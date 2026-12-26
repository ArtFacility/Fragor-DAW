/** The reactions people can send or pin. The character is what travels and what songs keep; the page draws its own picture for it (web/src/reactions.tsx). The server has the same list (server/live.go). 🗿 stands for the gigachad, so that an older Fragor shows something fitting. */
export const REACTIONS: [string, string][] = [
  ['👍', 'Thumbs up'], ['👎', 'Thumbs down'], ['❤️', 'Heart'], ['🔥', 'Fire'], ['😂', 'Laughing'],
  ['😮', 'Surprised'], ['🤔', 'Thinking'], ['👀', 'Eyes'], ['🎉', 'Party'], ['🎵', 'Music'],
  ['✨', 'Sparkles'], ['💤', 'Asleep'], ['💀', 'Skull'], ['💩', 'Poop'], ['🗿', 'Gigachad'],
];
export const reactionName = (e: string) => REACTIONS.find(r => r[0] === e)?.[1] ?? e;
