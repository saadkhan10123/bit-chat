"use client";

import { useEffect, useState } from "react";
import {
  addDoc,
  collection,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  limit,
  doc,
} from "firebase/firestore";
import { db, firebaseConfigured } from "@/lib/firebase";
import { deriveRoomId, deriveRoomKey, decryptMessage, encryptMessage } from "@/lib/crypto";
import { generateUniqueAlias } from "@/lib/alias";
import { getOrCreateSessionId } from "@/lib/session";
import type { ChatMessage, MessageDoc } from "@/lib/types";

type RoomState = {
  roomId: string;
  alias: string;
  roomKey: Uint8Array;
};

const MESSAGE_PAGE_SIZE = 50;

export default function ChatApp() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [aliasInput, setAliasInput] = useState("");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pageSize, setPageSize] = useState(MESSAGE_PAGE_SIZE);
  const [canLoadOlder, setCanLoadOlder] = useState(false);

  useEffect(() => {
    setSessionId(getOrCreateSessionId());
  }, []);

  useEffect(() => {
    if (!room) {
      return undefined;
    }

    const messagesRef = collection(db, "rooms", room.roomId, "messages");
    const messageQuery = query(
      messagesRef,
      orderBy("createdAt", "desc"),
      limit(pageSize)
    );

    const unsubscribe = onSnapshot(messageQuery, (snapshot) => {
      setCanLoadOlder(snapshot.size === pageSize);
      const items = snapshot.docs
        .map((document) => {
          const data = document.data() as MessageDoc;
          let text = "(unable to decrypt)";
          try {
            text = decryptMessage(room.roomKey, data.payload);
          } catch {
            text = "(unable to decrypt)";
          }

          return {
            id: document.id,
            alias: data.alias,
            text,
            createdAt: data.createdAt?.toDate?.() ?? null,
          };
        })
        .reverse();

      setMessages(items);
    });

    return () => unsubscribe();
  }, [room, pageSize]);

  async function handleJoin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!sessionId) {
      return;
    }

    if (!firebaseConfigured) {
      setJoinError("Firebase env vars are missing. Add them to .env.local.");
      return;
    }

    const trimmedPassphrase = passphrase.trim();
    if (!trimmedPassphrase) {
      setJoinError("Enter a passphrase to join a room.");
      return;
    }

    setJoinError(null);
    setJoining(true);

    try {
      const roomKey = await deriveRoomKey(trimmedPassphrase);
      const roomId = deriveRoomId(roomKey);
      const membersRef = collection(db, "rooms", roomId, "members");
      const membersSnapshot = await getDocs(membersRef);
      const existingAliases = new Set(
        membersSnapshot.docs.map((doc) => String(doc.data().alias))
      );

      let alias = aliasInput.trim();
      if (!alias) {
        alias = generateUniqueAlias(existingAliases);
      } else if (existingAliases.has(alias)) {
        setJoinError("Alias already in use in this room.");
        setJoining(false);
        return;
      }

      await setDoc(
        doc(db, "rooms", roomId, "members", sessionId),
        {
          alias,
          joinedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setRoom({ roomId, alias, roomKey });
      setPageSize(MESSAGE_PAGE_SIZE);
      setMessages([]);
      setDraft("");
    } catch (error) {
      console.error(error);
      setJoinError("Unable to join room. Check the passphrase and try again.");
    } finally {
      setJoining(false);
    }
  }

  async function handleSend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room) {
      return;
    }

    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }

    const payload = encryptMessage(room.roomKey, trimmed);
    await addDoc(collection(db, "rooms", room.roomId, "messages"), {
      alias: room.alias,
      payload,
      createdAt: serverTimestamp(),
    });

    setDraft("");
  }

  return (
    <section className="grid gap-8">
      <div className="rounded-[32px] border border-black/10 bg-white/90 p-8 shadow-[0_18px_60px_rgba(17,17,17,0.08)] backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-black/50">
              Passphrase rooms
            </p>
            <h2 className="mt-2 text-2xl font-semibold text-black">
              {room ? `Room ${room.roomId.slice(0, 12)}` : "Join a room"}
            </h2>
            <p className="mt-2 max-w-xl text-sm text-black/60">
              Messages are encrypted in your browser. Only the room key derived
              from your passphrase can decrypt them.
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-black/10 bg-black/5 px-4 py-2 text-xs text-black/60">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Session {sessionId ? sessionId.slice(0, 8) : "..."}
          </div>
        </div>

        {!room ? (
          <form className="mt-6 grid gap-4" onSubmit={handleJoin}>
            <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
              <label className="grid gap-2 text-sm text-black/70">
                Passphrase
                <input
                  type="password"
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                  className="rounded-2xl border border-black/10 bg-white px-4 py-3 text-base text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                  placeholder="room passphrase"
                />
              </label>
              <label className="grid gap-2 text-sm text-black/70">
                Alias (optional)
                <input
                  type="text"
                  value={aliasInput}
                  onChange={(event) => setAliasInput(event.target.value)}
                  className="rounded-2xl border border-black/10 bg-white px-4 py-3 text-base text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                  placeholder="ember-wren-441"
                />
              </label>
            </div>
            {joinError ? (
              <p className="text-sm text-red-600">{joinError}</p>
            ) : null}
            <button
              type="submit"
              disabled={joining}
              className="inline-flex items-center justify-center rounded-full bg-black px-6 py-3 text-sm font-semibold text-white transition hover:bg-black/90 disabled:cursor-not-allowed disabled:bg-black/60"
            >
              {joining ? "Deriving key..." : "Enter room"}
            </button>
          </form>
        ) : (
          <div className="mt-6 grid gap-6">
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-black/60">
              <div>
                Alias: <span className="font-semibold text-black">{room.alias}</span>
              </div>
              <button
                type="button"
                onClick={() => setPageSize((size) => size + MESSAGE_PAGE_SIZE)}
                disabled={!canLoadOlder}
                className="rounded-full border border-black/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-black/60 transition hover:border-black/30 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Load older
              </button>
            </div>

            <div className="grid gap-3">
              {messages.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-black/20 px-6 py-10 text-center text-sm text-black/50">
                  No messages yet. Start the conversation.
                </div>
              ) : (
                messages.map((message) => (
                  <div
                    key={message.id}
                    className="grid gap-1 rounded-2xl border border-black/10 bg-white px-4 py-3 shadow-sm"
                  >
                    <div className="flex items-center justify-between text-xs text-black/40">
                      <span className="font-semibold text-black/70">
                        {message.alias}
                      </span>
                      <span>
                        {message.createdAt
                          ? message.createdAt.toLocaleTimeString()
                          : "sending..."}
                      </span>
                    </div>
                    <p className="text-sm text-black/80">{message.text}</p>
                  </div>
                ))
              )}
            </div>

            <form className="grid gap-3" onSubmit={handleSend}>
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={3}
                className="resize-none rounded-2xl border border-black/10 bg-white px-4 py-3 text-base text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                placeholder="Write an encrypted message..."
              />
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-black/40">
                <span>Messages are encrypted before leaving your device.</span>
                <button
                  type="submit"
                  className="rounded-full bg-black px-5 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-white transition hover:bg-black/90"
                >
                  Send
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {[
          {
            title: "No plaintext storage",
            body: "Ciphertext, nonce, and timestamps only. Passphrases never leave the browser.",
          },
          {
            title: "Ephemeral sessions",
            body: "Session IDs live in memory by default. Enable local persistence only if needed.",
          },
          {
            title: "Minimal metadata",
            body: "No analytics, no crash reporting, no user agent logs.",
          },
        ].map((item) => (
          <div
            key={item.title}
            className="rounded-2xl border border-black/10 bg-white/80 p-5 text-sm text-black/70"
          >
            <h3 className="text-sm font-semibold text-black">{item.title}</h3>
            <p className="mt-2 text-xs leading-6 text-black/60">{item.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
