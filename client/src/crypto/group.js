/**
 * group.js: encrypted group messages for LAN Chat (owner: Ali).
 *
 * How a group message works:
 *   - The SERVER only remembers who is in each group (group id -> members).
 *   - The SENDER's phone makes one locked copy per member, each locked with the
 *     key it shares with that member (from e2e.js), and sends every copy.
 *   - The server delivers each copy like a normal 1-to-1 message, so all of
 *     Zaki's ack / retry / offline logic works for groups with no changes.
 *
 * Every copy gets its OWN id: "<message id>-<member>", e.g. "ali-1796646240000-zaki".
 * The server, acks and repeat-checking all work on id, so if the copies shared
 * one id, the server could think the 2nd copy is a repeat of the 1st and drop it
 * (the grading test "offline member gets each group message exactly once").
 * With unique ids, nobody else's code needs to change for groups.
 *
 * Cost: the sender encrypts N-1 times for a group of N. Fine for a small LAN
 * chat; big apps (Signal, WhatsApp) use "sender keys" to avoid this.
 */

/**
 * @param {import('./e2e.js').E2ESession} session  the sender's session
 * @param {{id:string, group:string, text:string}} msg  what the user typed
 * @param {string[]} members  everyone in the group (the server's list)
 * @returns {{ copies: object[], missingKeys: string[] }}
 *   copies:      ready-to-send JSON messages, one per member
 *   missingKeys: members we have no key for yet (show "waiting for key")
 */
export function encryptForGroup(session, msg, members) {
  const copies = [];
  const missingKeys = [];

  for (const member of members) {
    if (member === session.username) continue; // don't send to ourselves
    if (!session.hasKeyFor(member)) {
      missingKeys.push(member);
      continue;
    }
    copies.push(
      session.encryptMessage({
        type: 'message',
        id: `${msg.id}-${member}`, // unique per copy (see top of file)
        from: session.username,
        to: member,
        group: msg.group,
        text: msg.text,
      }),
    );
  }
  return { copies, missingKeys };
}

/** Ask the server to create a group. The creator is always a member. */
export function createGroupMessage(from, groupId, name, members) {
  const all = Array.from(new Set([from, ...members]));
  return { type: 'group_create', from, group: groupId, name, members: all };
}
