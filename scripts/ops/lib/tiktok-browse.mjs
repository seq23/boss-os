/**
 * The one email that asks a person to browse a new TikTok account before its first post (her words, 1 Jan 2027:
 * "noelle should send me an email to do 2-3 min of human browsing"). The loader script sends it when Boss OS
 * answers a load with `ask`; Boss OS marks it asked only after the mail was accepted, so a failed send is sent again.
 */
export async function askToBrowse(ask, { mark, to, send }) {
  const sent = await send("Noelle", {
    to,
    subject: `Browse the new TikTok account ${ask.account} for 2 to 3 minutes`,
    text: `The new account ${ask.account} is connected and has not been browsed yet. It will not post until it is marked done.`,
    owner: {
      layout: "note",
      why: "A new TikTok account needs a person to browse before it posts for the first time.",
      act: `Open ${ask.account}'s profile in Multilogin, browse ${ask.topic}${ask.language === "es" ? " in Spanish" : ""} for 2 to 3 minutes, then mark ${ask.account} done in Boss OS.`,
    },
    alert: "owner-question",
  });
  if (sent.ok) await mark(ask.account);
  return sent;
}
