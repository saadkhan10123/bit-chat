import ChatApp from "@/app/_components/ChatApp";

export default function Home() {
  return (
    <div className="min-h-screen px-6 pb-16 pt-12 sm:px-10 lg:px-16">
      <header className="mx-auto flex max-w-5xl flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.4em] text-black/40">
              BitChat
            </p>
            <h1 className="mt-3 text-4xl font-semibold text-black sm:text-5xl">
              Zero-plain-text rooms for fast, quiet chats.
            </h1>
          </div>
          <div className="rounded-full border border-black/10 bg-white/70 px-4 py-2 text-xs uppercase tracking-[0.3em] text-black/50">
            e2e encrypted
          </div>
        </div>
        <p className="max-w-2xl text-base text-black/60">
          BitChat keeps room access gated by a passphrase while the browser does
          all encryption. Metadata is minimized and session IDs stay ephemeral by
          default.
        </p>
      </header>

      <main className="mx-auto mt-12 flex max-w-5xl flex-1 flex-col">
        <ChatApp />
      </main>
    </div>
  );
}
