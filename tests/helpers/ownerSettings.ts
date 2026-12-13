/**
 * Her address settings as the tests know them: made-up addresses, never hers. Both vitest configs set them for every
 * suite, so no test depends on what the machine running it holds. A test of a missing setting takes it away itself.
 * The brokerage one sits on spry.vc because the reader refuses any other domain; nobody has that mailbox.
 */
export const OWNER_GMAIL = "owner@example.com";
export const BROKERAGE = "brokerage.test@spry.vc";
export const OWNER_PHONE = "owner.phone@example.net";
export const SIDE_INBOX = "side.inbox@example.org";
export const OWNER_TEST_SETTINGS = {
  BOSS_NOTIFY_TO: OWNER_GMAIL,
  BOSS_EXTRA_OWNER_SENDERS: [OWNER_GMAIL, BROKERAGE, OWNER_PHONE].join(","),
  BROKERAGE_MAILBOX: BROKERAGE,
  BOSS_SIDE_INBOX: SIDE_INBOX,
};
