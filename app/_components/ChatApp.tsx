"use client";

import { useEffect, useState, useRef } from "react";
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
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { db, storage, firebaseConfigured } from "@/lib/firebase";
import {
  deriveRoomId,
  deriveRoomKey,
  decryptMessage,
  encryptMessage,
  encryptFile,
  decryptFile,
} from "@/lib/crypto";

interface ExtendedNotificationOptions extends NotificationOptions {
  badge?: string;
  vibrate?: number[];
}
import { generateUniqueAlias } from "@/lib/alias";
import { getOrCreateSessionId } from "@/lib/session";
import type { ChatMessage, MessageDoc } from "@/lib/types";

type RoomState = {
  roomId: string;
  alias: string;
  roomKey: Uint8Array;
};

const MESSAGE_PAGE_SIZE = 50;

// Stable color generator for alias badges and avatars
function getAliasColors(alias: string) {
  let hash = 0;
  for (let i = 0; i < alias.length; i++) {
    hash = alias.charCodeAt(i) + ((hash << 5) - hash);
  }
  const h = Math.abs(hash) % 360;
  return {
    bg: `hsl(${h}, 75%, 92%)`,
    text: `hsl(${h}, 85%, 22%)`,
    border: `hsl(${h}, 70%, 82%)`,
    raw: h,
  };
}

// Format message headers dynamically (Today, Yesterday, Tomorrow, Date)
function formatMessageDate(date: Date | null): string {
  if (!date) return "Sending...";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const dateStr = date.toDateString();
  if (dateStr === today.toDateString()) {
    return "Today";
  } else if (dateStr === yesterday.toDateString()) {
    return "Yesterday";
  } else if (dateStr === tomorrow.toDateString()) {
    return "Tomorrow";
  } else {
    return date.toLocaleDateString(undefined, {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }
}

// Format seconds into MM:SS format
function formatTime(secs: number): string {
  if (isNaN(secs) || !isFinite(secs)) return "0:00";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

// Fallback UUID v4 generator for non-secure contexts (HTTP) where crypto.randomUUID is undefined
function generateUUID(): string {
  if (typeof window !== "undefined" && window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Select the best supported audio MIME type for MediaRecorder (safeguarding iOS/Safari)
function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const types = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
    "audio/aac",
  ];
  for (const type of types) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return "";
}

// Sub-component to truncate long messages with Read More / Show Less toggle
function MessageText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const limit = 280;

  if (text.length <= limit) {
    return <p className="break-words select-text pr-12">{text}</p>;
  }

  return (
    <p className="break-words select-text pr-12">
      {expanded ? text : `${text.slice(0, limit)}...`}
      <button
        onClick={() => setExpanded(!expanded)}
        className="text-[#ff6b35] dark:text-[#ff8f61] hover:underline font-bold text-xs ml-1.5 focus:outline-none shrink-0"
      >
        {expanded ? "Show Less" : "Read More"}
      </button>
    </p>
  );
}

// Cache to prevent decrypting media multiple times
const decryptedCache = new Map<string, string>();

// Image bubble component with client-side decryption
function DecryptedImage({
  downloadUrl,
  roomKey,
  mimeType,
  alt,
}: {
  downloadUrl: string;
  roomKey: Uint8Array;
  mimeType: string;
  alt: string;
}) {
  const [src, setSrc] = useState<string | null>(() => decryptedCache.get(downloadUrl) || null);
  const [loading, setLoading] = useState(() => !decryptedCache.has(downloadUrl));
  const [error, setError] = useState(false);

  useEffect(() => {
    if (src) return;
    let active = true;

    fetch(downloadUrl)
      .then((res) => res.json())
      .then((payload) => {
        const decrypted = decryptFile(roomKey, payload);
        const blob = new Blob([decrypted as BlobPart], { type: mimeType });
        const objectUrl = URL.createObjectURL(blob);
        decryptedCache.set(downloadUrl, objectUrl);
        if (active) {
          setSrc(objectUrl);
          setLoading(false);
        }
      })
      .catch((e) => {
        console.error("Image decryption error:", e);
        if (active) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [downloadUrl, roomKey, mimeType, src]);

  if (loading) {
    return (
      <div className="w-[200px] h-[150px] bg-black/5 dark:bg-white/5 animate-pulse rounded-xl flex items-center justify-center">
        <svg className="w-6 h-6 text-black/20 dark:text-white/20 animate-spin" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-3 text-xs bg-red-500/10 text-red-500 rounded-xl select-none">
        Failed to decrypt media
      </div>
    );
  }

  return (
    <div className="relative group overflow-hidden rounded-xl cursor-pointer">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src || ""}
        alt={alt}
        className="max-w-full max-h-[250px] object-cover rounded-xl transition group-hover:scale-102"
        onClick={() => {
          if (src) window.open(src, "_blank");
        }}
      />
    </div>
  );
}

// Audio player bubble component with client-side decryption
function DecryptedAudio({
  downloadUrl,
  roomKey,
  mimeType,
  duration,
}: {
  downloadUrl: string;
  roomKey: Uint8Array;
  mimeType: string;
  duration?: number;
}) {
  const [src, setSrc] = useState<string | null>(() => decryptedCache.get(downloadUrl) || null);
  const [loading, setLoading] = useState(() => !decryptedCache.has(downloadUrl));
  const [error, setError] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(duration || 0);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (src) return;
    let active = true;

    fetch(downloadUrl)
      .then((res) => res.json())
      .then((payload) => {
        const decrypted = decryptFile(roomKey, payload);
        const blob = new Blob([decrypted as BlobPart], { type: mimeType });
        const objectUrl = URL.createObjectURL(blob);
        decryptedCache.set(downloadUrl, objectUrl);
        if (active) {
          setSrc(objectUrl);
          setLoading(false);
        }
      })
      .catch((e) => {
        console.error("Audio decryption error:", e);
        if (active) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [downloadUrl, roomKey, mimeType, src]);

  const handlePlayPause = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      audioRef.current.play();
    }
  };

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    setCurrentTime(audioRef.current.currentTime);
  };

  const handleLoadedMetadata = () => {
    if (!audioRef.current) return;
    if (!totalDuration) {
      setTotalDuration(audioRef.current.duration);
    }
  };

  const handleEnded = () => {
    setIsPlaying(false);
    setCurrentTime(0);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!audioRef.current) return;
    const seekTime = parseFloat(e.target.value);
    audioRef.current.currentTime = seekTime;
    setCurrentTime(seekTime);
  };

  if (loading) {
    return (
      <div className="w-[180px] py-3 flex items-center gap-3">
        <div className="w-8 h-8 rounded-full bg-black/5 dark:bg-white/5 animate-pulse shrink-0 flex items-center justify-center" />
        <div className="h-1.5 bg-black/5 dark:bg-white/5 animate-pulse rounded-full flex-1" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-3 text-xs bg-red-500/10 text-red-500 rounded-xl select-none">
        Failed to decrypt audio
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 w-[220px] select-none py-1 pr-10">
      {src && (
        <audio
          ref={audioRef}
          src={src}
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onEnded={handleEnded}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
        />
      )}

      {/* Play/Pause Button */}
      <button
        onClick={handlePlayPause}
        className="w-8 h-8 rounded-full bg-[#ff6b35] dark:bg-[#e05420] text-white flex items-center justify-center shrink-0 shadow-sm interactive-tap focus:outline-none"
      >
        {isPlaying ? (
          <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
            <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
          </svg>
        ) : (
          <svg className="w-4 h-4 fill-current translate-x-[1px]" viewBox="0 0 24 24">
            <path d="M8 5v14l11-7z" />
          </svg>
        )}
      </button>

      {/* Progress Track */}
      <div className="flex-1 flex flex-col gap-1 min-w-0">
        <input
          type="range"
          min={0}
          max={totalDuration || 1}
          value={currentTime}
          onChange={handleSeek}
          className="w-full accent-[#ff6b35] cursor-pointer h-1 rounded-lg bg-black/10 dark:bg-white/15 outline-none"
        />
        <div className="flex items-center justify-between text-[9px] opacity-60">
          <span>{formatTime(currentTime)}</span>
          <span>{formatTime(totalDuration)}</span>
        </div>
      </div>
    </div>
  );
}

// Client-side Image compression helper
async function compressImage(file: File): Promise<Blob> {
  const compressionPromise = new Promise<Blob>((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        const MAX_DIM = 1200;
        if (width > MAX_DIM || height > MAX_DIM) {
          if (width > height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else reject(new Error("Image compression failed"));
          },
          "image/jpeg",
          0.7
        );
      };
      img.onerror = () => reject(new Error("Image load failed"));
      img.src = event.target?.result as string;
    };
    reader.onerror = () => reject(new Error("File read failed"));
  });

  // 3-second timeout fallback to original file if compression hangs or fails
  const timeoutPromise = new Promise<Blob>((resolve) => {
    setTimeout(() => {
      console.warn("Image compression timed out. Uploading original file.");
      resolve(file);
    }, 3000);
  });

  return Promise.race([compressionPromise, timeoutPromise]);
}

// Encrypt and upload media to Firebase Storage
async function uploadEncryptedFile(
  roomKey: Uint8Array,
  roomId: string,
  fileBlob: Blob
): Promise<{ downloadUrl: string }> {
  const arrayBuffer = await fileBlob.arrayBuffer();
  const fileBytes = new Uint8Array(arrayBuffer);

  const encrypted = encryptFile(roomKey, fileBytes);
  const encryptedJson = JSON.stringify(encrypted);
  const uploadBlob = new Blob([encryptedJson], { type: "application/json" });

  const fileId = generateUUID();
  const storageRef = ref(storage, `rooms/${roomId}/files/${fileId}.bin`);

  await uploadBytes(storageRef, uploadBlob);
  const downloadUrl = await getDownloadURL(storageRef);

  return { downloadUrl };
}

// Browser push notification dispatcher
function showNotification(sender: string, text: string) {
  if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready
        .then((registration) => {
          registration.showNotification(`New message from ${sender}`, {
            body: text,
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            vibrate: [200, 100, 200],
          } as ExtendedNotificationOptions);
        })
        .catch((e) => {
          console.error("Service Worker not ready for notification", e);
          new Notification(`New message from ${sender}`, {
            body: text,
            icon: "/icon-192.png",
          });
        });
    } else {
      new Notification(`New message from ${sender}`, {
        body: text,
        icon: "/icon-192.png",
      });
    }
  }
}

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
  const [members, setMembers] = useState<string[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);

  // Layout View states
  const [mobileView, setMobileView] = useState<"list" | "chat" | "info">("chat");
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [darkMode, setDarkMode] = useState(false);

  // Voice Recording state
  const [recording, setRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingDurationRef = useRef(0);
  const recordingCancelledRef = useRef(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  // Track loaded message IDs to prevent notification floods
  const seenMessageIds = useRef<Set<string>>(new Set());

  // Initialize session
  useEffect(() => {
    const id = getOrCreateSessionId();
    setTimeout(() => {
      setSessionId(id);
    }, 0);
  }, []);

  // Initialize Theme (Dark Mode) from localStorage or System Preference
  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("bitchat-theme");
      const isDark =
        saved === "dark" ||
        (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches);
      setTimeout(() => {
        setDarkMode(isDark);
      }, 0);
    }
  }, []);

  // Sync dynamically with system preference changes when no user override exists
  useEffect(() => {
    if (typeof window === "undefined") return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (e: MediaQueryListEvent) => {
      const saved = localStorage.getItem("bitchat-theme");
      if (!saved) {
        setDarkMode(e.matches);
      }
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);

  // Apply Theme root class to document element
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [darkMode]);

  // Request browser notification permissions on room unlock
  useEffect(() => {
    if (room && typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default") {
        Notification.requestPermission();
      }
    }
  }, [room]);

  const toggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    localStorage.setItem("bitchat-theme", next ? "dark" : "light");
  };

  // Auto-fill passphrase from URL hash
  useEffect(() => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      if (hash.startsWith("#passphrase=")) {
        const encoded = hash.substring("#passphrase=".length);
        try {
          const decoded = decodeURIComponent(encoded);
          setTimeout(() => {
            setPassphrase(decoded);
          }, 0);
        } catch (e) {
          console.error("Failed to decode passphrase from URL hash", e);
        }
      }
    }
  }, []);

  // Subscribe to real-time messages and member updates
  useEffect(() => {
    if (!room) {
      return undefined;
    }

    // 1. Messages Listener
    const messagesRef = collection(db, "rooms", room.roomId, "messages");
    const messageQuery = query(
      messagesRef,
      orderBy("createdAt", "desc"),
      limit(pageSize)
    );

    const unsubscribeMessages = onSnapshot(messageQuery, (snapshot) => {
      setCanLoadOlder(snapshot.size === pageSize);
      const isFirstTime = seenMessageIds.current.size === 0;

      const items = snapshot.docs
        .map((document) => {
          const data = document.data() as MessageDoc;
          let text = "(unable to decrypt)";
          try {
            text = decryptMessage(room.roomKey, data.payload);
          } catch {
            text = "(unable to decrypt)";
          }

          const id = document.id;
          const isNew = !seenMessageIds.current.has(id);
          seenMessageIds.current.add(id);

          // Push Notifications: only trigger for real-time messages from other users
          if (!isFirstTime && isNew && data.alias !== room.alias) {
            const msgTime = data.createdAt?.toDate?.() || new Date();
            const isRecent = new Date().getTime() - msgTime.getTime() < 15000;
            if (isRecent) {
              // Extract payload details if JSON to prevent notification showing raw JSON
              let plainNotifyText = text;
              try {
                const parsed = JSON.parse(text);
                if (parsed && typeof parsed === "object") {
                  if (parsed.type === "image") plainNotifyText = "📷 Shared an image";
                  else if (parsed.type === "audio") plainNotifyText = "🎤 Shared a voice message";
                  else if (parsed.text) plainNotifyText = parsed.text;
                }
              } catch {
                // normal text
              }
              showNotification(data.alias, plainNotifyText);
            }
          }

          return {
            id,
            alias: data.alias,
            text,
            createdAt: data.createdAt?.toDate?.() ?? null,
          };
        })
        .reverse();

      setMessages(items);
    });

    // 2. Members Listener
    const membersRef = collection(db, "rooms", room.roomId, "members");
    const unsubscribeMembers = onSnapshot(membersRef, (snapshot) => {
      const activeAliases = snapshot.docs.map(
        (doc) => (doc.data().alias as string) || "anonymous"
      );
      setMembers(Array.from(new Set(activeAliases)));
    });

    return () => {
      unsubscribeMessages();
      unsubscribeMembers();
    };
  }, [room, pageSize]);

  // Smooth scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleJoin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!sessionId) return;

    if (!firebaseConfigured) {
      setJoinError("Firebase configuration is missing. Add credentials to your environment.");
      return;
    }

    const trimmedPassphrase = passphrase.trim();
    if (!trimmedPassphrase) {
      setJoinError("Enter a passphrase to unlock or create a secure vault.");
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
      setDraft("");
      setMobileView("chat"); // Directly switch to chat feed on mobile join
    } catch (error) {
      console.error(error);
      setJoinError("Unable to open the vault. Please verify your keys and try again.");
    } finally {
      setJoining(false);
    }
  }

  async function handleSend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room) return;

    const trimmed = draft.trim();
    if (!trimmed) return;

    const messageObj = JSON.stringify({
      type: "text",
      text: trimmed,
    });

    const payload = encryptMessage(room.roomKey, messageObj);
    await addDoc(collection(db, "rooms", room.roomId, "messages"), {
      alias: room.alias,
      payload,
      createdAt: serverTimestamp(),
    });

    setDraft("");
  }

  // Voice Message Recording Triggers
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      recordingDurationRef.current = 0;
      recordingCancelledRef.current = false;
      
      const mimeType = getSupportedAudioMimeType();
      const options = {
        mimeType,
        audioBitsPerSecond: 16000, // 16kbps mono-equivalent compress
      };

      const recorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        // Stop all media tracks to release hardware locks
        stream.getTracks().forEach((track) => track.stop());

        if (audioChunksRef.current.length === 0) return;

        const audioBlob = new Blob(audioChunksRef.current, {
          type: mimeType,
        });

        // Skip upload if cancelled in state
        if (recordingCancelledRef.current) return;

        const duration = recordingDurationRef.current;
        if (duration === 0) return;

        try {
          setJoining(true); // Loading overlay trigger
          const { downloadUrl } = await uploadEncryptedFile(
            room!.roomKey,
            room!.roomId,
            audioBlob
          );

          const audioPayload = JSON.stringify({
            type: "audio",
            downloadUrl,
            mimeType,
            duration,
          });

          const encrypted = encryptMessage(room!.roomKey, audioPayload);
          await addDoc(collection(db, "rooms", room!.roomId, "messages"), {
            alias: room!.alias,
            payload: encrypted,
            createdAt: serverTimestamp(),
          });
        } catch (e) {
          console.error("Audio recording dispatch failed:", e);
        } finally {
          setJoining(false);
          setRecordingDuration(0);
          recordingDurationRef.current = 0;
        }
      };

      recorder.start();
      setRecording(true);
      setRecordingDuration(0);

      // Increment recording clock
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration((prev) => {
          const next = prev + 1;
          recordingDurationRef.current = next;
          return next;
        });
      }, 1000);
    } catch (err) {
      console.error("Microphone permission denied:", err);
    }
  };

  const stopRecording = (cancel: boolean) => {
    if (!mediaRecorderRef.current) return;
    
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    setRecording(false);
    
    if (cancel) {
      recordingCancelledRef.current = true;
      recordingDurationRef.current = 0;
      setRecordingDuration(0); // Flag to skip upload
    }

    mediaRecorderRef.current.stop();
  };

  // Image upload triggers
  const triggerAttachment = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !room) return;

    try {
      setJoining(true); // Loading indicator
      let uploadBlob: Blob = file;

      if (file.type.startsWith("image/")) {
        uploadBlob = await compressImage(file);
      }

      const { downloadUrl } = await uploadEncryptedFile(
        room.roomKey,
        room.roomId,
        uploadBlob
      );

      const msgPayload = JSON.stringify({
        type: "image",
        downloadUrl,
        mimeType: file.type,
      });

      const encrypted = encryptMessage(room.roomKey, msgPayload);
      await addDoc(collection(db, "rooms", room.roomId, "messages"), {
        alias: room.alias,
        payload: encrypted,
        createdAt: serverTimestamp(),
      });
    } catch (e) {
      console.error("File upload fail:", e);
    } finally {
      setJoining(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  function handleCopyInviteLink() {
    if (!passphrase) return;
    const url = new URL(window.location.href);
    url.hash = `passphrase=${encodeURIComponent(passphrase)}`;
    navigator.clipboard.writeText(url.toString());
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  function handleLeave() {
    if (typeof window !== "undefined") {
      window.location.hash = "";
    }
    setRoom(null);
    setMessages([]);
    setMembers([]);
    setPassphrase("");
    setAliasInput("");
    seenMessageIds.current.clear(); // Clear local caches
  }

  const containerWidthClass = room ? "lg:max-w-[1360px]" : "max-w-[500px]";

  // Helper track variable to group dates when mapping messages
  let lastDateStr = "";

  return (
    <div className={`w-full ${containerWidthClass} h-full bg-[#f0f2f5] dark:bg-neutral-900 flex flex-col overflow-hidden transition-all duration-300 relative border border-black/5 dark:border-white/5`}>
      
      {/* GLOBAL LOADING SPINNER CARD OVERLAY */}
      {joining && (
        <div className="absolute inset-0 bg-black/30 dark:bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center pointer-events-auto">
          <div className="bg-white/80 dark:bg-neutral-900/80 p-6 rounded-3xl border border-black/5 dark:border-white/5 shadow-2xl flex flex-col items-center gap-3">
            <svg className="w-10 h-10 text-[#ff6b35] animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            <span className="text-xs font-bold text-[#1c1a17] dark:text-[#f5eedf] select-none animate-pulse">
              Processing E2E payload...
            </span>
          </div>
        </div>
      )}

      {/* 1. VAULT ENTRANCE (NOT LOGGED IN) */}
      {!room ? (
        <div className="flex-1 flex flex-col justify-between p-6 md:p-10 bg-gradient-to-b from-[#f7f0e2] to-[#dad3c8] dark:from-neutral-900 dark:to-neutral-950">
          
          {/* Header Action theme switcher */}
          <div className="self-end">
            <button
              type="button"
              onClick={toggleDarkMode}
              className="p-2 text-black/40 hover:text-black dark:text-white/40 dark:hover:text-white rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition"
              title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            >
              {darkMode ? (
                <svg className="w-5.5 h-5.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364-6.364l-.707.707M6.343 17.657l-.707.707m12.728 0l-.707-.707M6.343 6.343l-.707-.707M12 8a4 4 0 100 8 4 4 0 000-8z" />
                </svg>
              ) : (
                <svg className="w-5.5 h-5.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                </svg>
              )}
            </button>
          </div>

          {/* Secure vault Join card */}
          <div className="flex-1 flex flex-col justify-center items-center max-w-sm mx-auto w-full">
            <div className="w-16 h-16 bg-[#ff6b35]/15 dark:bg-[#ff6b35]/10 rounded-3xl flex items-center justify-center mb-6 shadow-inner border border-[#ff6b35]/10">
              <svg className="w-8 h-8 text-[#ff6b35]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>

            <h1 className="text-3xl font-bold tracking-tight text-center text-[#1c1a17] dark:text-[#f5eedf]">
              BitChat Vault
            </h1>
            <p className="mt-2 text-sm text-center text-[#1c1a17]/60 dark:text-[#f5eedf]/60 leading-relaxed">
              Zero-plain-text chats. Everything is encrypted directly in your browser.
            </p>

            {/* Input Form */}
            <form className="mt-8 w-full flex flex-col gap-4" onSubmit={handleJoin}>
              
              {/* Passphrase Input */}
              <div className="flex flex-col gap-1.5 relative">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#1c1a17]/50 dark:text-[#f5eedf]/50 ml-1">
                  Passphrase
                </span>
                <div className="relative">
                  <input
                    type={showPassphrase ? "text" : "password"}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    className="w-full rounded-2xl border border-black/5 dark:border-white/5 bg-white dark:bg-neutral-800 pl-4 pr-12 py-3.5 text-base text-[#1c1a17] dark:text-[#f5eedf] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#ff6b35]/25 transition"
                    placeholder="Enter secret room key"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase(!showPassphrase)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-black/30 hover:text-black/60 dark:text-white/30 dark:hover:text-white/60 focus:outline-none transition p-1"
                  >
                    {showPassphrase ? (
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {/* Alias Input */}
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#1c1a17]/50 dark:text-[#f5eedf]/50 ml-1">
                  Alias <span className="text-[10px] text-[#1c1a17]/40 dark:text-[#f5eedf]/40 font-normal">(Optional)</span>
                </span>
                <input
                  type="text"
                  value={aliasInput}
                  onChange={(e) => setAliasInput(e.target.value)}
                  className="w-full rounded-2xl border border-black/5 dark:border-white/5 bg-white dark:bg-neutral-800 px-4 py-3.5 text-base text-[#1c1a17] dark:text-[#f5eedf] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#ff6b35]/25 transition"
                  placeholder="e.g. shadow-cougar-99"
                />
              </div>

              {joinError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400 px-1 mt-1">{joinError}</p>
              )}

              <button
                type="submit"
                disabled={joining}
                className="mt-4 w-full interactive-tap inline-flex items-center justify-center rounded-2xl bg-[#ff6b35] py-3.5 text-base font-semibold text-white hover:bg-[#e05420] shadow-md disabled:cursor-not-allowed disabled:bg-opacity-70 focus:outline-none"
              >
                {joining ? (
                  <span className="flex items-center gap-2">
                    <svg className="animate-spin h-5 w-5 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    Deriving Vault Key...
                  </span>
                ) : (
                  "Open Secure Room"
                )}
              </button>
            </form>
          </div>

          {/* Footer session badge */}
          <div className="mt-8 text-center flex items-center justify-center gap-2 select-none">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[11px] font-mono tracking-widest text-[#1c1a17]/40 dark:text-[#f5eedf]/40 uppercase">
              Session: {sessionId ? sessionId.slice(0, 8) : "..."}
            </span>
          </div>
        </div>
      ) : (

        /* 2. CHAT CLIENT SYSTEM (3-COLUMN RESPONSIVE LAYOUT) */
        <div className="flex-1 flex flex-row h-full overflow-hidden relative">
          
          {/* COLUMN 1: LEFT SIDEBAR (CHAT/ROOM LIST) */}
          <aside 
            className={`${
              mobileView === "list" ? "flex" : "hidden"
            } md:flex flex-col w-full md:w-[320px] lg:w-[360px] border-r border-black/5 dark:border-white/5 bg-white dark:bg-neutral-950 h-full overflow-hidden shrink-0 select-none`}
          >
            {/* Sidebar header (User Profile info) */}
            <div className="px-4 py-3 bg-[#f0f2f5] dark:bg-neutral-900 flex items-center justify-between border-b border-black/5 dark:border-white/5">
              <div className="flex items-center gap-3">
                <div 
                  className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shadow-sm"
                  style={{
                    backgroundColor: getAliasColors(room.alias).bg,
                    color: getAliasColors(room.alias).text,
                    border: `1px solid ${getAliasColors(room.alias).border}`
                  }}
                >
                  {room.alias.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#1c1a17] dark:text-[#f5eedf] truncate max-w-[120px] lg:max-w-[150px] leading-tight">
                    {room.alias}
                  </div>
                  <span className="text-[9px] text-[#1c1a17]/50 dark:text-[#f5eedf]/50 font-mono tracking-wider">ONLINE</span>
                </div>
              </div>

              {/* Sidebar top controls */}
              <div className="flex items-center gap-1">
                {/* Theme Switcher Toggle */}
                <button
                  type="button"
                  onClick={toggleDarkMode}
                  className="p-2 text-[#1c1a17]/60 dark:text-white/40 hover:text-black dark:hover:text-white rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition"
                  title="Toggle theme"
                >
                  {darkMode ? (
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364-6.364l-.707.707M6.343 17.657l-.707.707m12.728 0l-.707-.707M6.343 6.343l-.707-.707M12 8a4 4 0 100 8 4 4 0 000-8z" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                    </svg>
                  )}
                </button>

                <button
                  onClick={handleLeave}
                  className="p-2 text-red-500/80 hover:text-red-500 rounded-full hover:bg-red-500/5 transition interactive-tap"
                  title="Return to Vault entry"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Search bar mock layout */}
            <div className="px-3.5 py-2 border-b border-black/5 dark:border-white/5 bg-[#ffffff] dark:bg-neutral-950">
              <div className="w-full bg-[#f0f2f5] dark:bg-neutral-900 rounded-lg px-3 py-1.5 flex items-center gap-2">
                <svg className="w-4 h-4 text-black/30 dark:text-white/30 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input 
                  type="text" 
                  placeholder="Search secure chats"
                  className="bg-transparent text-xs w-full focus:outline-none placeholder-black/35 dark:placeholder-white/30 text-black dark:text-white"
                  disabled
                />
              </div>
            </div>

            {/* Chat List Box */}
            <div className="flex-1 overflow-y-auto custom-scrollbar bg-white dark:bg-neutral-950 p-1">
              
              {/* Selected Room Chat Item */}
              <div
                onClick={() => setMobileView("chat")}
                className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#ffebe3]/60 dark:bg-[#ff6b35]/10 border border-[#ff6b35]/10 dark:border-[#ff6b35]/20 cursor-pointer transition select-none hover:bg-[#ffebe3]/85 dark:hover:bg-[#ff6b35]/15"
              >
                <div 
                  className="w-12 h-12 rounded-full flex items-center justify-center font-bold text-base shrink-0 shadow-sm bg-[#ff6b35]/15 text-[#ff6b35] dark:bg-[#ff6b35]/25 dark:text-[#ff6b35]"
                >
                  SR
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-[#1c1a17] dark:text-neutral-200 truncate">
                      Secure Room
                    </h4>
                    <span className="text-[10px] text-black/40 dark:text-white/40 font-mono">
                      {messages.length > 0 && messages[messages.length - 1].createdAt
                        ? messages[messages.length - 1].createdAt!.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : "Active"}
                    </span>
                  </div>
                  <p className="text-xs text-black/50 dark:text-neutral-400 truncate mt-1">
                    {messages.length > 0
                      ? messages[messages.length - 1].text.startsWith("{")
                        ? "Structured E2EE Payload"
                        : `${messages[messages.length - 1].alias}: ${messages[messages.length - 1].text}`
                      : "No messages in secure channel."}
                  </p>
                </div>
              </div>

              {/* Action item Switch Room */}
              <div
                onClick={handleLeave}
                className="mt-2 flex items-center gap-3.5 p-3.5 rounded-xl border border-dashed border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer transition select-none text-black/50 dark:text-white/40 hover:text-black/80 dark:hover:text-white/80"
              >
                <div className="w-12 h-12 rounded-full border border-dashed border-black/20 dark:border-white/20 flex items-center justify-center shrink-0">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                  </svg>
                </div>
                <div>
                  <h4 className="text-sm font-semibold leading-snug">Switch / Join Room</h4>
                  <p className="text-[11px] opacity-75 mt-0.5">Derive key for a different room passphrase.</p>
                </div>
              </div>
            </div>

            {/* Sidebar session details footer */}
            <div className="p-3.5 border-t border-black/5 dark:border-white/5 bg-[#f0f2f5] dark:bg-neutral-900 text-center flex items-center justify-center gap-1.5">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span className="text-[10px] font-mono truncate text-[#1c1a17]/50 dark:text-[#f5eedf]/50 max-w-[200px]">
                ID: {room.roomId.slice(0, 16)}...
              </span>
            </div>
          </aside>

          {/* COLUMN 2: CENTER PANEL (CHAT FEED WINDOW) */}
          <div 
            className={`${
              mobileView === "chat" ? "flex" : "hidden"
            } md:flex flex-col flex-1 h-full bg-[#efeae2] dark:bg-neutral-950 relative overflow-hidden`}
          >
            {/* Header bar */}
            <header className="bg-white dark:bg-neutral-900 px-4 py-3 flex items-center justify-between border-b border-black/5 dark:border-white/5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] z-10">
              
              {/* Left room details summary */}
              <div 
                onClick={() => {
                  if (window.innerWidth < 768) {
                    setMobileView("info");
                  } else {
                    setShowRightPanel(!showRightPanel);
                  }
                }}
                className="flex items-center gap-3 cursor-pointer select-none min-w-0"
              >
                {/* Mobile Back Arrow to list view */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMobileView("list");
                  }}
                  className="md:hidden p-1.5 text-black/60 hover:text-black dark:text-white/60 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition mr-0.5 shrink-0"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                  </svg>
                </button>

                <div 
                  className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm bg-[#ff6b35]/15 text-[#ff6b35] dark:bg-[#ff6b35]/25 dark:text-[#ff6b35] shadow-inner shrink-0"
                >
                  SR
                </div>
                <div className="min-w-0">
                  <h2 className="font-bold text-sm text-[#1c1a17] dark:text-[#f5eedf] leading-none flex items-center gap-1.5">
                    Secure Room
                    <span className="text-[9px] bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400 px-1.5 py-0.5 rounded-full font-mono font-bold tracking-wider shrink-0 select-none">
                      E2EE
                    </span>
                  </h2>
                  <p className="text-[11px] text-[#1c1a17]/50 dark:text-[#f5eedf]/50 mt-1 truncate max-w-[150px] lg:max-w-md select-none">
                    {members.length > 0 ? members.join(", ") : "Connecting..."}
                  </p>
                </div>
              </div>

              {/* Right header actions */}
              <div className="flex items-center gap-1 select-none">
                
                {/* Copy Invite Link icon trigger */}
                <button
                  onClick={handleCopyInviteLink}
                  className="p-2 text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition interactive-tap relative"
                  title="Copy room invitation URL"
                >
                  {copiedLink ? (
                    <svg className="w-5 h-5 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 10.742l4.028-2.014m0 5.618l-4.028-2.014m1.117-7.933a3 3 0 11-3 3 3 3 0 013-3zm0 12a3 3 0 11-3 3 3 3 0 013-3zm0-6a3 3 0 11-3 3 3 3 0 013-3z" />
                    </svg>
                  )}
                  {copiedLink && (
                    <span className="absolute bottom-full right-0 mb-2 whitespace-nowrap bg-black text-white text-[10px] px-2 py-1 rounded shadow-lg animate-fade-in font-medium">
                      Invite Copied!
                    </span>
                  )}
                </button>

                {/* Show Info Panel */}
                <button
                  onClick={() => {
                    if (window.innerWidth < 768) {
                      setMobileView("info");
                    } else {
                      setShowRightPanel(!showRightPanel);
                    }
                  }}
                  className={`p-2 rounded-xl transition interactive-tap ${
                    showRightPanel && mobileView !== "list"
                      ? "text-[#ff6b35] hover:bg-[#ff6b35]/10"
                      : "text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5"
                  }`}
                  title="View members & profile"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </button>
              </div>
            </header>

            {/* Message Pane Area (CSS Dotted Wallpaper) */}
            <div 
              ref={messageContainerRef}
              className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-2.5 custom-scrollbar relative"
              style={{
                backgroundImage: darkMode 
                  ? `radial-gradient(rgba(255, 255, 255, 0.015) 1.5px, transparent 1.5px)`
                  : `radial-gradient(rgba(28, 26, 23, 0.015) 1.5px, transparent 1.5px)`,
                backgroundSize: "16px 16px"
              }}
            >
              {/* Older messages trigger */}
              {canLoadOlder && (
                <button
                  onClick={() => setPageSize((size) => size + MESSAGE_PAGE_SIZE)}
                  className="self-center my-2 text-[10px] font-bold uppercase tracking-wider text-[#1c1a17]/40 dark:text-[#f5eedf]/40 hover:text-[#1c1a17]/70 dark:hover:text-[#f5eedf]/75 py-1.5 px-3.5 rounded-full border border-black/5 dark:border-white/5 bg-white/70 dark:bg-neutral-800/80 shadow-sm transition"
                >
                  Load older messages
                </button>
              )}

              {/* No message banner */}
              {messages.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 select-none">
                  <div className="w-12 h-12 bg-white dark:bg-neutral-800 border border-black/5 dark:border-white/10 rounded-full flex items-center justify-center text-black/30 dark:text-white/30 mb-3 shadow-sm">
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                  </div>
                  <p className="text-xs font-bold text-[#1c1a17]/50 dark:text-[#f5eedf]/50">Start the secure conversation</p>
                  <p className="text-[10px] text-[#1c1a17]/35 dark:text-[#f5eedf]/35 mt-1 max-w-[200px] leading-relaxed">
                    Write a message below. It will be sealed locally before leaving your device.
                  </p>
                </div>
              ) : (
                messages.map((message, index) => {
                  const isMe = message.alias === room.alias;
                  const colors = getAliasColors(message.alias);
                  
                  // Calendar date string logic to display Separator Header
                  const messageDate = message.createdAt;
                  const dateStr = messageDate ? messageDate.toDateString() : "sending";
                  const showDateSeparator = dateStr !== lastDateStr;
                  if (messageDate) {
                    lastDateStr = dateStr;
                  }

                  // Inspect grouping constraints
                  const showSenderHeader = index === 0 || messages[index - 1].alias !== message.alias;

                  // Parse message payload (supports image, audio structured objects)
                  let msgType = "text";
                  let msgContent = message.text;
                  let downloadUrl = "";
                  let mimeType = "";
                  let duration = 0;

                  try {
                    const parsed = JSON.parse(message.text);
                    if (parsed && typeof parsed === "object" && parsed.type) {
                      msgType = parsed.type;
                      downloadUrl = parsed.downloadUrl || "";
                      mimeType = parsed.mimeType || "";
                      duration = parsed.duration || 0;
                      msgContent = parsed.text || "";
                    }
                  } catch {
                    // Fallback to raw text message (backwards compatibility)
                  }

                  return (
                    <div key={message.id} className="flex flex-col w-full">
                      
                      {/* 1. Date Grouping separator banner */}
                      {showDateSeparator && (
                        <div className="flex justify-center my-3.5 select-none">
                          <span className="text-[10px] font-bold bg-white/70 dark:bg-neutral-800/80 text-black/50 dark:text-white/60 px-3.5 py-1 rounded-full border border-black/5 dark:border-white/5 uppercase tracking-wider shadow-[0_1px_2px_rgba(0,0,0,0.03)] backdrop-blur-md">
                            {formatMessageDate(messageDate)}
                          </span>
                        </div>
                      )}

                      {/* 2. Message Bubble Wrapper */}
                      <div
                        className={`flex flex-col max-w-[82%] ${
                          isMe ? "self-end items-end" : "self-start items-start"
                        } ${showSenderHeader ? "mt-2.5" : "mt-0.5"}`}
                      >
                        {/* Received Username Header */}
                        {!isMe && showSenderHeader && (
                          <span 
                            className="text-[11px] font-bold mb-0.5 ml-2 tracking-wide select-none"
                            style={{ color: colors.text }}
                          >
                            {message.alias}
                          </span>
                        )}

                        {/* Bubble box */}
                        <div
                          className={`px-3 py-1.5 shadow-[0_1px_1.5px_rgba(0,0,0,0.06)] text-[14.5px] leading-relaxed relative ${
                            isMe
                              ? "bg-[#ffefe9] dark:bg-[#b84a21] text-[#1c1a17] dark:text-white border border-[#ffd2c2] dark:border-[#963712] rounded-[16px] rounded-tr-none"
                              : "bg-white dark:bg-neutral-800 text-[#1c1a17] dark:text-[#f5eedf] border border-black/5 dark:border-white/10 rounded-[16px] rounded-tl-none"
                          }`}
                        >
                          {/* Render bubble content based on dynamic E2EE attachment type */}
                          {msgType === "image" ? (
                            <DecryptedImage
                              downloadUrl={downloadUrl}
                              roomKey={room.roomKey}
                              mimeType={mimeType}
                              alt="E2EE media attachments"
                            />
                          ) : msgType === "audio" ? (
                            <DecryptedAudio
                              downloadUrl={downloadUrl}
                              roomKey={room.roomKey}
                              mimeType={mimeType}
                              duration={duration}
                            />
                          ) : (
                            <MessageText text={msgContent} />
                          )}
                          
                          {/* Timestamp badge */}
                          <div 
                            className={`absolute bottom-1 right-2 text-[9px] flex items-center justify-end gap-0.5 select-none opacity-50 ${
                              isMe ? "text-[#a04e2f] dark:text-white/80" : "text-black/40 dark:text-[#f5eedf]/60"
                            }`}
                          >
                            <span>
                              {message.createdAt
                                ? message.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                : "..."}
                            </span>
                            {isMe && (
                              <svg className="w-3.5 h-3.5 text-[#ff6b35] dark:text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                              </svg>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Bottom Keyboard-safe Input Footer */}
            <footer className="p-3 bg-[#f0f2f5] dark:bg-neutral-900 border-t border-black/5 dark:border-white/5 flex items-center gap-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-10 shadow-inner select-none">
              
              {/* Attachment selector */}
              <input
                type="file"
                ref={fileInputRef}
                className="hidden"
                accept="image/*"
                onChange={handleFileChange}
              />
              <button 
                type="button" 
                onClick={triggerAttachment}
                className="text-black/40 hover:text-black dark:text-white/40 dark:hover:text-white shrink-0 transition p-1 hover:bg-black/5 dark:hover:bg-white/5 rounded-full"
                title="Attach photo"
              >
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
              </button>

              {/* DYNAMIC FOOTER: RECORDING CONTROLS vs CHAT INPUT */}
              {recording ? (
                <div className="flex-1 flex items-center justify-between bg-white dark:bg-neutral-800 rounded-full border border-black/5 dark:border-white/10 px-4 py-2 text-sm">
                  <span className="flex items-center gap-2 text-red-500 font-bold animate-pulse">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-600 inline-block" />
                    Recording {formatTime(recordingDuration)}
                  </span>
                  
                  <div className="flex items-center gap-2">
                    {/* Discard / Cancel Button */}
                    <button
                      type="button"
                      onClick={() => stopRecording(true)}
                      className="p-1 text-black/50 hover:text-red-500 dark:text-white/50 dark:hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition"
                      title="Cancel audio recording"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>

                    {/* Send Audio Button */}
                    <button
                      type="button"
                      onClick={() => stopRecording(false)}
                      className="w-7 h-7 rounded-full bg-[#ff6b35] hover:bg-[#e05420] text-white flex items-center justify-center shadow"
                      title="Send Voice Message"
                    >
                      <svg className="w-4 h-4 transform rotate-45 -translate-x-[1px] translate-y-[1px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                      </svg>
                    </button>
                  </div>
                </div>
              ) : (
                <form 
                  className="flex-1 flex items-center gap-2 bg-white dark:bg-neutral-800 rounded-full border border-black/5 dark:border-white/10 px-4 py-2 focus-within:ring-2 focus-within:ring-[#ff6b35]/25 transition" 
                  onSubmit={handleSend}
                >
                  <input
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder="Secure message..."
                    className="flex-1 bg-transparent text-sm text-[#1c1a17] dark:text-[#f5eedf] focus:outline-none placeholder-black/35 dark:placeholder-white/30 py-0.5"
                  />
                  
                  {/* Send text OR micro switch based on draft input */}
                  {draft.trim().length > 0 ? (
                    <button
                      type="submit"
                      className="w-8 h-8 rounded-full bg-[#ff6b35] hover:bg-[#e05420] text-white flex items-center justify-center shrink-0 transition interactive-tap"
                    >
                      <svg className="w-4 h-4 transform rotate-45 -translate-x-[1px] translate-y-[1px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                      </svg>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startRecording}
                      className="w-8 h-8 rounded-full bg-[#ff6b35] hover:bg-[#e05420] text-white flex items-center justify-center shrink-0 transition interactive-tap"
                      title="Record voice message"
                    >
                      <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                      </svg>
                    </button>
                  )}
                </form>
              )}
            </footer>
          </div>

          {/* COLUMN 3: RIGHT PANEL (ROOM DETAILS / ROSTER LIST) */}
          <aside 
            className={`${
              mobileView === "info" ? "flex" : "hidden"
            } ${
              showRightPanel ? "lg:flex" : "lg:hidden"
            } flex-col w-full lg:w-[320px] border-l border-black/5 dark:border-white/5 bg-white dark:bg-neutral-950 h-full overflow-hidden shrink-0 select-none`}
          >
            {/* Header Title */}
            <div className="px-5 py-4 border-b border-black/5 dark:border-white/5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileView("chat")}
                  className="lg:hidden p-1 text-black/60 hover:text-black dark:text-white/60 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 rounded-full mr-1 shrink-0"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <h3 className="font-bold text-sm text-[#1c1a17] dark:text-[#f5eedf]">Room Details</h3>
              </div>
              <button
                onClick={() => setShowRightPanel(false)}
                className="hidden lg:block p-1 text-black/40 dark:text-white/40 hover:text-black dark:hover:text-white rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition"
                title="Close Info Sidebar"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Details scroll container */}
            <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-6 custom-scrollbar">
              
              {/* Vault graphic avatar */}
              <div className="flex flex-col items-center text-center">
                <div className="w-20 h-20 bg-gradient-to-tr from-[#ff6b35]/20 to-[#ff6b35]/5 dark:from-[#ff6b35]/10 dark:to-neutral-900 rounded-3xl flex items-center justify-center shadow-inner border border-[#ff6b35]/15 mb-3">
                  <svg className="w-10 h-10 text-[#ff6b35]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                </div>
                <h3 className="font-bold text-base text-[#1c1a17] dark:text-[#f5eedf] leading-tight">Secure Channel</h3>
                <span className="text-[10px] text-emerald-700 bg-emerald-500/10 dark:bg-emerald-500/20 dark:text-emerald-400 font-bold px-2 py-0.5 rounded-full select-none tracking-wider mt-1">
                  SECURED
                </span>
              </div>

              {/* Room ID hash block */}
              <div className="flex flex-col gap-1.5 p-3 rounded-2xl bg-[#f0f2f5] dark:bg-neutral-900 border border-black/5 dark:border-white/5">
                <span className="text-[10px] font-bold text-black/40 dark:text-white/40 uppercase tracking-wider ml-0.5 select-none">
                  Derived Room Hash
                </span>
                <div className="bg-white/80 dark:bg-neutral-800 p-2 rounded-xl border border-black/5 dark:border-white/5 text-[11px] font-mono break-all leading-relaxed select-text text-black/70 dark:text-[#f5eedf]/70">
                  {room.roomId}
                </div>
              </div>

              {/* Roster members listing */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-[10px] font-bold text-[#1c1a17]/50 dark:text-[#f5eedf]/50 uppercase tracking-wider px-1 select-none">
                  <span>Room Roster ({members.length})</span>
                </div>
                
                <div className="flex flex-col gap-1.5">
                  {members.map((member) => {
                    const colors = getAliasColors(member);
                    const isMe = member === room.alias;
                    return (
                      <div
                        key={member}
                        className="flex items-center justify-between p-2 rounded-xl bg-white dark:bg-neutral-900 hover:bg-[#f0f2f5] dark:hover:bg-neutral-800 transition border border-black/5 dark:border-white/5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 shadow-sm"
                            style={{
                              backgroundColor: colors.bg,
                              color: colors.text,
                              border: `1px solid ${colors.border}`,
                            }}
                          >
                            {member.slice(0, 2).toUpperCase()}
                          </div>
                          <span className="text-xs font-bold text-[#1c1a17] dark:text-[#f5eedf] truncate max-w-[130px]">
                            {member} {isMe && <span className="text-[9px] text-[#ff6b35] font-bold uppercase ml-1">(you)</span>}
                          </span>
                        </div>
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Crypto info widget */}
              <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-[#ff6b35]/5 p-4 flex flex-col gap-2">
                <h4 className="text-xs font-bold text-[#ff6b35] flex items-center gap-1.5 select-none">
                  <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                  </svg>
                  Security Profile
                </h4>
                <p className="text-[10.5px] text-[#1c1a17]/65 dark:text-[#f5eedf]/65 leading-relaxed">
                  Encryption keys are derived via <b>Argon2id</b> on your device and are never sent over the network. Payload data is fully sealed with <b>XChaCha20-Poly1305</b>.
                </p>
                <div className="border-t border-black/5 dark:border-white/5 mt-1 pt-1.5 flex flex-col gap-1 text-[9px] text-black/40 dark:text-[#f5eedf]/40 font-mono select-none">
                  <div>- Mode: Standalone PWA</div>
                  <div>- Transport: TLS 1.3 / E2EE</div>
                  <div>- Storage: Memory-Only</div>
                </div>
              </div>
            </div>

            {/* Sidebar actions footer */}
            <div className="p-4 border-t border-black/5 dark:border-white/5 bg-[#f0f2f5] dark:bg-neutral-900 flex flex-col gap-2">
              <button
                onClick={handleCopyInviteLink}
                className="w-full py-2.5 px-3 rounded-xl border border-black/5 dark:border-white/5 bg-white dark:bg-neutral-800 hover:bg-[#fcf8f2] dark:hover:bg-neutral-700 text-xs font-bold text-[#1c1a17] dark:text-[#f5eedf] transition flex items-center justify-center gap-1.5 interactive-tap"
              >
                {copiedLink ? (
                  <>
                    <svg className="w-4 h-4 text-emerald-600 animate-pulse shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    <span className="text-emerald-700 font-bold dark:text-emerald-400">Invite Link Copied!</span>
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4 text-[#1c1a17]/60 dark:text-[#f5eedf]/60 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 10.742l4.028-2.014m0 5.618l-4.028-2.014m1.117-7.933a3 3 0 11-3 3 3 3 0 013-3zm0 12a3 3 0 11-3 3 3 3 0 013-3zm0-6a3 3 0 11-3 3 3 3 0 013-3z" />
                    </svg>
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>

              <button
                onClick={handleLeave}
                className="w-full py-2.5 px-3 rounded-xl border border-red-500/10 hover:border-red-500/20 bg-red-500/5 hover:bg-red-500/10 text-xs font-bold text-red-600 transition flex items-center justify-center gap-1.5 interactive-tap"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
                Exit Room
              </button>
            </div>
          </aside>

        </div>
      )}
    </div>
  );
}
