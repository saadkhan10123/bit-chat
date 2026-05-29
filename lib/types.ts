import type { Timestamp } from "firebase/firestore";

export type EncryptedPayload = {
  v: 1;
  n: string;
  c: string;
};

export type MessageDoc = {
  alias: string;
  payload: EncryptedPayload;
  createdAt: Timestamp | null;
};

export type ChatMessage = {
  id: string;
  alias: string;
  text: string;
  createdAt: Date | null;
};
