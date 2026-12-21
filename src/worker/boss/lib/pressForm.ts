/**
 * A LINK IN AN EMAIL NEVER ACTS BY ITSELF (21 Dec 2026). Opening the link shows what will happen and one
 * button; only her press posts it. The pages used to post themselves with a script, so a mail scanner that
 * runs script could send a reply, answer an invitation or drop an item. Never add a script here.
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export type Press = { title: string; line: string; label: string };

export const pressForm = (action: string, label: string): string =>
  `<form method="post" action="?do=${encodeURIComponent(action)}"><button type="submit">${esc(label)}</button></form>`;
