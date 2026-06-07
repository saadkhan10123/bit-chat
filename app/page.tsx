import ChatApp from "@/app/_components/ChatApp";

export default function Home() {
  return (
    <main className="w-full h-[100dvh] lg:h-[95vh] max-w-full lg:max-w-[1360px] flex flex-col items-center justify-center p-0 overflow-hidden lg:rounded-2xl lg:shadow-2xl">
      <ChatApp />
    </main>
  );
}

