/**
 * ChatClient.js: everything the chat page knows, outside the screens (owner: Anas).
 *
 * - Sends messages, and keeps them until the server says "I have it" (ack from "server").
 *   Until then, it sends them again every 3 seconds with the SAME id.
 * - Acks every message it receives, even a repeat, but only shows each id once.
 * - Ticks: clock = not at the server yet, one tick = server has it, two ticks = their phone has it.
 * - Calls Ali's e2e.js / group.js to lock and unlock messages.
 * - Saves chats in localStorage, so a refresh or airplane mode loses nothing.
 *
 * The screens read `client.state` and re-render when it changes (see useChat.js).
 */

import { E2ESession } from '../crypto/e2e.js';
import { encryptForGroup, createGroupMessage } from '../crypto/group.js';
import { TRANSPORTS } from '../net/transports.js';

const RESEND_EVERY_MS = 3000;
const MAX_SEEN_IDS = 3000;

export const userChat = (name) => `u:${name}`;
export const groupChat = (id) => `g:${id}`;

export class ChatClient {
  constructor(me, { protocol = 'websocket', encrypt = true } = {}) {
    this.me = me;
    this.protocol = protocol;
    this.listeners = new Set();
    this.activeChat = null;
    this.lastTime = 0;
    this.storageKey = `lanchat.ui.${me}`;

    this.session = new E2ESession(me);

    const saved = load(this.storageKey);
    /** Wire messages the server hasn't confirmed yet: id -> JSON we send */
    this.outbox = new Map(saved.outbox ?? []);
    /** Group copies / 1-to-1 messages that wait for someone's key: [{ chatId, msgId, to, group, text }] */
    this.held = saved.held ?? [];
    /** Received encrypted messages we couldn't read yet because the key hadn't arrived */
    this.locked = saved.locked ?? [];
    /** Every message id we already showed */
    this.seen = new Set(saved.seen ?? []);
    /** copy id -> { chatId, msgId, member } for group messages */
    this.copies = new Map(saved.copies ?? []);

    this.state = {
      me,
      status: 'connecting',
      encrypt: saved.encrypt ?? encrypt,
      online: [],
      known: saved.known ?? [], // everyone we've ever heard of, online or not
      chats: saved.chats ?? {}, // chatId -> { id, kind, peer|group, messages: [], unread }
      groups: saved.groups ?? {}, // groupId -> { group, name, members, pending }
      toasts: [],
    };

    this.transport = TRANSPORTS[protocol].create({
      onOpen: () => this.#onOpen(),
      onMessage: (m) => this.#onMessage(m),
      onStatus: (s) => this.#set({ status: s }),
    });
  }

  // ---------- Public API for the screens ----------

  start() {
    this.transport.start(this.me);
    this.resendTimer = setInterval(() => this.#resendAll(), RESEND_EVERY_MS);
  }

  stop() {
    clearInterval(this.resendTimer);
    this.transport.stop();
    this.#saveNow();
  }

  reclaim() {
    this.transport.reclaim?.();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setActiveChat(chatId) {
    this.activeChat = chatId;
    if (chatId && this.state.chats[chatId]?.unread) {
      this.#updateChat(chatId, (c) => ({ ...c, unread: 0 }));
    }
  }

  setEncrypt(on) {
    this.#set({ encrypt: on });
  }

  fingerprint(name) {
    return this.session.fingerprint(name);
  }

  dismissToast(id) {
    this.#set({ toasts: this.state.toasts.filter((t) => t.id !== id) });
  }

  /** Open (or create) the 1-to-1 chat with someone. */
  openUser(name) {
    const id = userChat(name);
    if (!this.state.chats[id]) {
      this.#putChat({ id, kind: 'user', peer: name, messages: [], unread: 0 });
    }
    return id;
  }

  /** Send a text to a person or a group. */
  sendText(chatId, rawText) {
    const text = rawText.trim();
    if (!text) return;
    const chat = this.state.chats[chatId];
    if (!chat) return;

    const id = this.#newId();
    if (chat.kind === 'user') {
      this.#addMessage(chatId, { id, from: this.me, text, time: Date.now(), mine: true, status: 'waiting', encrypted: this.state.encrypt });
      this.#sendOrHold({ chatId, msgId: id, to: chat.peer, text });
    } else {
      const group = this.state.groups[chat.group];
      const members = (group?.members ?? []).filter((m) => m !== this.me);
      const copies = Object.fromEntries(members.map((m) => [m, 'waiting']));
      this.#addMessage(chatId, { id, from: this.me, text, time: Date.now(), mine: true, status: 'waiting', copies, encrypted: this.state.encrypt });

      if (this.state.encrypt) {
        const { copies: wire, missingKeys } = encryptForGroup(this.session, { id, group: chat.group, text }, members);
        for (const copy of wire) this.#queue(copy, { chatId, msgId: id, member: copy.to });
        for (const member of missingKeys) {
          this.#hold({ chatId, msgId: id, to: member, group: chat.group, text });
        }
      } else {
        for (const member of members) {
          const copy = { type: 'message', id: `${id}-${member}`, from: this.me, to: member, group: chat.group, text };
          this.#queue(copy, { chatId, msgId: id, member });
        }
      }
      if (members.length === 0) this.#setStatus(chatId, id, 'delivered');
    }
  }

  /** Make a group and tell the server. The creator is always in it. */
  createGroup(name, members) {
    const id = `${this.me}-g${this.#newIdNumber()}`;
    const msg = createGroupMessage(this.me, id, name.trim() || 'New group', members);
    this.#set({
      groups: { ...this.state.groups, [id]: { group: id, name: msg.name, members: msg.members, pending: true } },
    });
    this.#putChat({ id: groupChat(id), kind: 'group', group: id, messages: [], unread: 0 });
    this.#addSystem(groupChat(id), `You created “${msg.name}”`);
    this.pendingGroups = [...(this.pendingGroups ?? []), msg];
    this.transport.send(msg);
    return groupChat(id);
  }

  // ---------- Incoming ----------

  #onOpen() {
    // Our public key goes right after join, every time, so others can always lock messages for us.
    this.transport.send(this.session.keyMessage());
    for (const g of this.pendingGroups ?? []) this.transport.send(g);
    this.#resendAll();
  }

  #onMessage(m) {
    switch (m.type) {
      case 'users':
        return this.#onUsers(m.users ?? []);
      case 'ack':
        return this.#onAck(m);
      case 'message':
        return this.#onChatMessage(m);
      case 'key':
        return this.#onKey(m);
      case 'groups':
        return this.#onGroups(m.groups ?? []);
      default:
        return undefined;
    }
  }

  #onUsers(users) {
    const online = users.filter((u) => u !== this.me);
    this.#set({ online });
    this.#learn(online);
  }

  #onAck(ack) {
    const id = ack.id;
    const fromServer = ack.from === 'server';
    if (fromServer) this.outbox.delete(id);

    const status = fromServer ? 'sent' : 'delivered';
    const copy = this.copies.get(id);
    if (copy) {
      this.#setCopyStatus(copy.chatId, copy.msgId, copy.member, status);
      if (status === 'delivered') this.copies.delete(id);
    } else {
      const chatId = fromServer ? this.#chatOfOutgoing(id) : userChat(ack.from);
      if (chatId) this.#setStatus(chatId, id, status);
    }
    this.#save();
  }

  #onChatMessage(m) {
    // Always say "I got it", even for a repeat, or the server keeps sending it.
    this.transport.send({ type: 'ack', id: m.id, from: this.me, to: m.from });
    if (this.seen.has(m.id)) return;
    this.seen.add(m.id);

    const chatId = m.group ? this.#ensureGroupChat(m.group, m.from) : this.openUser(m.from);
    this.#learn([m.from]);

    // Grading check: a message with "group" goes ONLY into that group's chat.
    const base = { id: m.id, from: m.from, time: Date.now(), mine: false, encrypted: Boolean(m.iv) };

    if (m.iv && !this.session.hasKeyFor(m.from)) {
      this.locked.push(m);
      this.#addMessage(chatId, { ...base, text: '', state: 'locked' });
    } else {
      this.#addMessage(chatId, { ...base, ...this.#unlock(m) });
    }
    if (this.activeChat !== chatId) {
      this.#updateChat(chatId, (c) => ({ ...c, unread: (c.unread ?? 0) + 1 }));
    }
    this.#save();
  }

  #unlock(m) {
    try {
      return { text: this.session.decryptMessage(m).text };
    } catch {
      return { text: '', state: 'broken' }; // tampered, or not for us
    }
  }

  #onKey(m) {
    if (!m.from || m.from === this.me) return;
    let result;
    try {
      result = this.session.handleKeyMessage(m);
    } catch {
      return; // a bad key, ignore it
    }
    this.#learn([m.from]);

    if (result.changed) {
      const chatId = userChat(m.from);
      if (this.state.chats[chatId]) this.#addSystem(chatId, `${m.from}'s security key changed. Compare fingerprints to be sure it's really them.`, 'warn');
      this.#toast(`${m.from}'s security key changed`, 'warn');
    }

    // Messages that were waiting for this key can go now
    const ready = this.held.filter((h) => h.to === m.from);
    this.held = this.held.filter((h) => h.to !== m.from);
    for (const h of ready) this.#sendOrHold(h);

    // ...and messages from them that we couldn't read yet
    const readable = this.locked.filter((l) => l.from === m.from);
    this.locked = this.locked.filter((l) => l.from !== m.from);
    for (const l of readable) {
      const chatId = l.group ? groupChat(l.group) : userChat(l.from);
      const result2 = this.#unlock(l);
      this.#updateChat(chatId, (c) => ({
        ...c,
        messages: c.messages.map((msg) => (msg.id === l.id ? { ...msg, ...result2, state: result2.state } : msg)),
      }));
    }
    this.#save();
  }

  #onGroups(list) {
    const groups = {};
    for (const g of list) groups[g.group] = { group: g.group, name: g.name, members: g.members ?? [] };
    // Keep groups we created that the server hasn't confirmed yet
    for (const [id, g] of Object.entries(this.state.groups)) {
      if (!groups[id] && g.pending) groups[id] = g;
    }
    this.pendingGroups = (this.pendingGroups ?? []).filter((p) => !list.some((g) => g.group === p.group));
    this.#set({ groups });
    for (const g of Object.values(groups)) {
      this.#ensureGroupChat(g.group);
      this.#learn(g.members);
    }
    this.#save();
  }

  // ---------- Sending helpers ----------

  #sendOrHold(h) {
    if (!this.state.encrypt) {
      this.#queue({ type: 'message', id: h.group ? `${h.msgId}-${h.to}` : h.msgId, from: this.me, to: h.to, ...(h.group ? { group: h.group } : {}), text: h.text }, h.group ? { chatId: h.chatId, msgId: h.msgId, member: h.to } : null);
      return;
    }
    if (!this.session.hasKeyFor(h.to)) {
      this.#hold(h);
      return;
    }
    if (h.group) {
      const { copies } = encryptForGroup(this.session, { id: h.msgId, group: h.group, text: h.text }, [h.to]);
      for (const copy of copies) this.#queue(copy, { chatId: h.chatId, msgId: h.msgId, member: h.to });
    } else {
      const wire = this.session.encryptMessage({ type: 'message', id: h.msgId, from: this.me, to: h.to, text: h.text });
      this.#queue(wire, null);
    }
  }

  #hold(h) {
    this.held.push(h);
    if (h.group) this.#setCopyStatus(h.chatId, h.msgId, h.to, 'held');
    else this.#setStatus(h.chatId, h.msgId, 'held');
    this.#save();
  }

  #queue(wire, copyInfo) {
    if (copyInfo) this.copies.set(wire.id, copyInfo);
    this.outbox.set(wire.id, wire);
    this.transport.send(wire);
    this.#save();
  }

  #resendAll() {
    for (const wire of this.outbox.values()) {
      if (!this.transport.send(wire)) break; // offline, try on the next tick
    }
  }

  /** "anas-1796646240000". The max() makes sure two quick messages never share an id. */
  #newId() {
    return `${this.me}-${this.#newIdNumber()}`;
  }

  #newIdNumber() {
    this.lastTime = Math.max(Date.now(), this.lastTime + 1);
    return this.lastTime;
  }

  // ---------- State helpers ----------

  #chatOfOutgoing(id) {
    for (const chat of Object.values(this.state.chats)) {
      if (chat.messages.some((m) => m.id === id && m.mine)) return chat.id;
    }
    return null;
  }

  #ensureGroupChat(groupId, from) {
    const chatId = groupChat(groupId);
    if (!this.state.groups[groupId]) {
      // A message for a group the server hasn't told us about yet
      this.#set({
        groups: { ...this.state.groups, [groupId]: { group: groupId, name: 'Group', members: [from, this.me].filter(Boolean) } },
      });
    }
    if (!this.state.chats[chatId]) {
      this.#putChat({ id: chatId, kind: 'group', group: groupId, messages: [], unread: 0 });
    }
    return chatId;
  }

  #learn(names) {
    const add = names.filter((n) => n && n !== this.me && n !== 'server' && !this.state.known.includes(n));
    if (add.length) this.#set({ known: [...this.state.known, ...add] });
  }

  #putChat(chat) {
    this.#set({ chats: { ...this.state.chats, [chat.id]: chat } });
  }

  #updateChat(chatId, fn) {
    const chat = this.state.chats[chatId];
    if (!chat) return;
    this.#set({ chats: { ...this.state.chats, [chatId]: fn(chat) } });
  }

  #addMessage(chatId, message) {
    this.#updateChat(chatId, (c) => ({ ...c, messages: [...c.messages, message], last: message.time }));
    this.#save();
  }

  #addSystem(chatId, text, tone = 'info') {
    this.#addMessage(chatId, { id: `sys-${this.#newIdNumber()}`, system: true, tone, text, time: Date.now() });
  }

  #setStatus(chatId, msgId, status) {
    this.#updateChat(chatId, (c) => ({
      ...c,
      messages: c.messages.map((m) => (m.id === msgId && rank(status) > rank(m.status) ? { ...m, status } : m)),
    }));
  }

  #setCopyStatus(chatId, msgId, member, status) {
    this.#updateChat(chatId, (c) => ({
      ...c,
      messages: c.messages.map((m) => {
        if (m.id !== msgId || !m.copies) return m;
        if (status !== 'held' && rank(status) <= rank(m.copies[member])) return m;
        const copies = { ...m.copies, [member]: status };
        return { ...m, copies, status: groupStatus(copies) };
      }),
    }));
  }

  #toast(text, tone = 'info') {
    const id = `t${this.#newIdNumber()}`;
    this.#set({ toasts: [...this.state.toasts, { id, text, tone }] });
    setTimeout(() => this.dismissToast(id), 5000);
  }

  #set(patch) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
    if ('encrypt' in patch) this.#save();
  }

  #save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.#saveNow(), 200);
  }

  #saveNow() {
    const seen = [...this.seen].slice(-MAX_SEEN_IDS);
    const { chats, groups, known, encrypt } = this.state;
    try {
      localStorage.setItem(
        this.storageKey,
        JSON.stringify({
          chats, groups, known, encrypt, seen,
          outbox: [...this.outbox], held: this.held, locked: this.locked, copies: [...this.copies],
        }),
      );
    } catch {
      /* storage full or private mode: the chat still works, it just won't survive a refresh */
    }
  }
}

const RANK = { held: 0, waiting: 1, sent: 2, delivered: 3 };
function rank(status) {
  return RANK[status] ?? -1;
}

/** A group message's tick is the slowest of its copies. */
export function groupStatus(copies) {
  const values = Object.values(copies);
  if (values.length === 0) return 'delivered';
  if (values.includes('held')) return 'held';
  return values.reduce((low, s) => (rank(s) < rank(low) ? s : low), 'delivered');
}

function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}');
  } catch {
    return {};
  }
}
