import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ImagePlus,
  MessageCircle,
  MessageSquareText,
  Mic,
  Send,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/lib/supabase";
import type { MoxeraUser } from "@/lib/moxera";

type SupportMessage = {
  id: string;
  user_id: string;
  username: string;
  sender_id: string;
  sender_role: "user" | "admin";
  body: string;
  attachment_path: string | null;
  attachment_type: string | null;
  attachment_name: string | null;
  attachment_url?: string | null;
  created_at: string;
  read_at: string | null;
};

const BUCKET = "moxera-support";
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_FILE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
];

async function fetchMessages(userId: string) {
  if (!supabase) return [] as SupportMessage[];
  const { data, error } = await supabase
    .from("moxera_support_messages")
    .select(
      "id,user_id,username,sender_id,sender_role,body,attachment_path,attachment_type,attachment_name,created_at,read_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw error;
  return Promise.all(
    (data ?? []).map(async (message) => {
      if (!message.attachment_path) return message as SupportMessage;
      const { data: signed } = await supabase!.storage
        .from(BUCKET)
        .createSignedUrl(message.attachment_path, 3600);
      return {
        ...message,
        attachment_url: signed?.signedUrl ?? null,
      } as SupportMessage;
    }),
  );
}

function useIncomingMessages(userId: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["support-messages", userId], [userId]);
  const query = useQuery({
    queryKey,
    queryFn: () => fetchMessages(userId!),
    enabled: Boolean(userId && enabled),
  });

  useEffect(() => {
    if (!supabase || !userId) return;
    const channel = supabase
      .channel(`support-user-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "moxera_support_messages",
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey });
          void queryClient.invalidateQueries({
            queryKey: ["support-unread", userId],
          });
        },
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [queryClient, queryKey, userId]);

  return query;
}

function useMessageComposer(
  userId: string,
  username: string,
  role: "user" | "admin",
  onSent?: (message: SupportMessage) => void,
) {
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);

  useEffect(
    () => () => {
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = "";
    if (!selected) return;
    if (!ACCEPTED_FILE_TYPES.includes(selected.type)) {
      toast.error("Chagua picha au faili la sauti linalokubalika.");
      return;
    }
    if (selected.size > MAX_FILE_BYTES) {
      toast.error("Faili lisizidi MB 10.");
      return;
    }
    setFile(selected);
  }

  async function toggleRecording() {
    if (recording) {
      recorder.current?.stop();
      setRecording(false);
      stream.current?.getTracks().forEach((track) => track.stop());
      return;
    }
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      toast.error(
        "Kifaa hiki hakiwezi kurekodi sauti. Tumia kitufe cha kuambatisha faili.",
      );
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/mp4",
        "audio/webm",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const mediaRecorder = new MediaRecorder(
        media,
        mimeType ? { mimeType } : undefined,
      );
      const chunks: BlobPart[] = [];
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      mediaRecorder.onstop = () => {
        const recordedType =
          mediaRecorder.mimeType.split(";")[0] || "audio/webm";
        const blob = new Blob(chunks, { type: recordedType });
        const extension = recordedType.includes("mp4") ? "m4a" : "webm";
        const recorded = new File([blob], `voice-message.${extension}`, {
          type: blob.type,
        });
        if (recorded.size <= MAX_FILE_BYTES) setFile(recorded);
        else toast.error("Sauti imezidi MB 10. Rekodi ujumbe mfupi zaidi.");
        media.getTracks().forEach((track) => track.stop());
      };
      recorder.current = mediaRecorder;
      mediaRecorder.start();
      setRecording(true);
    } catch {
      toast.error("Ruhusu matumizi ya microphone ili kurekodi sauti.");
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || sending || (!body.trim() && !file)) return;
    setSending(true);
    let uploadedPath: string | null = null;
    try {
      if (file) {
        const extension =
          file.name
            .split(".")
            .pop()
            ?.toLowerCase()
            .replace(/[^a-z0-9]/g, "") || "bin";
        uploadedPath = `${userId}/${crypto.randomUUID()}.${extension}`;
        const { error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(uploadedPath, file, {
            contentType: file.type,
            upsert: false,
          });
        if (uploadError) throw uploadError;
      }
      const { data: authData, error: authError } =
        await supabase.auth.getUser();
      if (authError || !authData.user)
        throw new Error("Ingia tena kabla ya kutuma ujumbe.");
      const { data: sentMessage, error } = await supabase
        .from("moxera_support_messages")
        .insert({
          user_id: userId,
          username,
          sender_id: authData.user.id,
          sender_role: role,
          body: body.trim(),
          attachment_path: uploadedPath,
          attachment_type: file?.type ?? null,
          attachment_name: file?.name ?? null,
        })
        .select(
          "id,user_id,username,sender_id,sender_role,body,attachment_path,attachment_type,attachment_name,created_at,read_at",
        )
        .single();
      if (error) throw error;
      if (!sentMessage) throw new Error("Ujumbe haukupokelewa na server.");
      setBody("");
      setFile(null);
      onSent?.(sentMessage as SupportMessage);
      toast.success(
        role === "admin"
          ? "Jibu limetumwa kwa mteja."
          : "Ujumbe umetumwa kwa Customer Service.",
      );
    } catch (error) {
      if (uploadedPath)
        await supabase.storage.from(BUCKET).remove([uploadedPath]);
      toast.error(
        error instanceof Error
          ? error.message
          : "Ujumbe haukutumwa. Jaribu tena.",
      );
    } finally {
      setSending(false);
    }
  }

  return {
    body,
    setBody,
    file,
    setFile,
    sending,
    recording,
    chooseFile,
    toggleRecording,
    send,
  };
}

function Composer({
  composer,
  disabled = false,
}: {
  composer: ReturnType<typeof useMessageComposer>;
  disabled?: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <form
      onSubmit={composer.send}
      className="flex flex-col gap-2 border-t border-border pt-3"
    >
      {composer.file && (
        <div
          className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-xs"
          role="status"
        >
          <span className="truncate">{composer.file.name}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Ondoa faili"
            onClick={() => composer.setFile(null)}
          >
            <X />
          </Button>
        </div>
      )}
      <Textarea
        aria-label="Andika ujumbe"
        placeholder="Andika ujumbe…"
        value={composer.body}
        onChange={(event) => composer.setBody(event.target.value)}
        rows={2}
        className="max-h-28 min-h-14 resize-none"
        disabled={disabled || composer.sending}
      />
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <input
            ref={fileInput}
            type="file"
            accept="image/*,audio/*"
            className="sr-only"
            onChange={composer.chooseFile}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Ambatisha picha au sauti"
            onClick={() => fileInput.current?.click()}
            disabled={disabled || composer.sending}
          >
            <ImagePlus />
          </Button>
          <Button
            type="button"
            variant={composer.recording ? "destructive" : "ghost"}
            size="icon"
            aria-label={
              composer.recording ? "Simamisha kurekodi" : "Rekodi sauti"
            }
            onClick={() => void composer.toggleRecording()}
            disabled={disabled || composer.sending}
          >
            <Mic />
          </Button>
          <span className="text-xs text-muted-foreground">
            Picha/sauti hadi MB 10
          </span>
        </div>
        <Button
          type="submit"
          size="sm"
          disabled={
            disabled ||
            composer.sending ||
            (!composer.body.trim() && !composer.file)
          }
        >
          <Send data-icon="inline-start" />
          {composer.sending ? "Inatuma…" : "Tuma"}
        </Button>
      </div>
    </form>
  );
}

function MessageList({
  messages,
  currentUserId,
  currentLabel = "Wewe",
}: {
  messages: SupportMessage[];
  currentUserId: string;
  currentLabel?: string;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);
  if (!messages.length)
    return (
      <div className="flex flex-1 items-center justify-center text-center text-sm text-muted-foreground">
        Ujumbe wako utaonekana hapa. Tuandikie tukusaidie.
      </div>
    );
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-2"
      aria-live="polite"
      aria-label="Ujumbe wa mazungumzo"
    >
      {messages.map((message) => {
        const mine = message.sender_id === currentUserId;
        const senderLabel = mine
          ? currentLabel
          : message.sender_role === "admin"
            ? "Customer Service"
            : message.username;
        return (
          <article
            key={message.id}
            className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}
          >
            <span
              className={`text-xs font-semibold text-muted-foreground ${mine ? "text-right" : "text-left"}`}
            >
              {senderLabel}
            </span>
            <div
              className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm ${mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border border-border bg-muted text-foreground"}`}
            >
              {message.body && (
                <p className="whitespace-pre-wrap break-words leading-relaxed">
                  {message.body}
                </p>
              )}
              {message.attachment_url &&
                message.attachment_type?.startsWith("image/") && (
                  <a
                    href={message.attachment_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <img
                      className="mt-2 max-h-52 max-w-full rounded-lg object-contain"
                      src={message.attachment_url}
                      alt={message.attachment_name || "Picha iliyoambatishwa"}
                    />
                  </a>
                )}
              {message.attachment_url &&
                message.attachment_type?.startsWith("audio/") && (
                  <audio
                    className="mt-2 max-w-full"
                    controls
                    preload="none"
                    src={message.attachment_url}
                  >
                    Kifaa chako hakiwezi kucheza sauti hii.
                  </audio>
                )}
            </div>
            <time
              className="text-[10px] text-muted-foreground"
              dateTime={message.created_at}
            >
              {new Date(message.created_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
          </article>
        );
      })}
      <div ref={bottom} />
    </div>
  );
}

export function CustomerSupportChat({
  user,
  floating = false,
}: {
  user: MoxeraUser;
  floating?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"options" | "chat">("options");
  const queryClient = useQueryClient();
  const userId = user.id ?? "";
  const username = user.username ?? "Mteja";
  const unread = useQuery({
    queryKey: ["support-unread", userId],
    enabled: Boolean(supabase && userId),
    queryFn: async () => {
      const { count, error } = await supabase!
        .from("moxera_support_messages")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("sender_role", "admin")
        .is("read_at", null);
      if (error) throw error;
      return count ?? 0;
    },
  });
  const messages = useIncomingMessages(userId, open && view === "chat");
  const composer = useMessageComposer(userId, username, "user", () => {
    void queryClient.invalidateQueries({
      queryKey: ["support-messages", userId],
    });
  });

  useEffect(() => {
    if (!supabase || !open || view !== "chat") return;
    const pending =
      messages.data?.filter(
        (message) => message.sender_role === "admin" && !message.read_at,
      ) ?? [];
    if (!pending.length) return;
    void supabase
      .from("moxera_support_messages")
      .update({ read_at: new Date().toISOString() })
      .in(
        "id",
        pending.map((message) => message.id),
      );
    void queryClient.invalidateQueries({
      queryKey: ["support-unread", userId],
    });
  }, [messages.data, open, queryClient, userId, view]);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setView("options");
      }}
    >
      <DialogTrigger asChild>
        <Button
          size={floating ? "icon" : "sm"}
          variant="outline"
          className={
            floating
              ? "customer-service-blink fixed bottom-5 right-4 z-50 flex size-18 items-center justify-center overflow-hidden rounded-full border-4 border-background bg-card p-0 shadow-2xl ring-2 ring-primary/40 transition-transform hover:scale-105 focus-visible:ring-4 sm:right-6 sm:size-20"
              : "relative"
          }
          aria-label={`Fungua Customer Services${unread.data ? `, ${unread.data} ujumbe mpya` : ""}`}
          aria-haspopup="dialog"
        >
          {floating ? (
            <>
              <img
                src="/customer-care.png"
                alt=""
                aria-hidden="true"
                className="size-full object-cover"
              />
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground shadow"
              >
                {unread.data ? (
                  <span className="text-[10px] font-bold">{unread.data}</span>
                ) : (
                  <MessageCircle />
                )}
              </span>
            </>
          ) : (
            <>
              <MessageCircle data-icon="inline-start" />
              Customer Services
              {Boolean(unread.data) && (
                <span className="absolute -right-2 -top-2 flex min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-5 text-destructive-foreground">
                  {unread.data}
                </span>
              )}
            </>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent
        className={
          view === "chat"
            ? "flex h-[min(80dvh,640px)] max-w-lg flex-col gap-3 p-4 sm:p-5"
            : "max-w-sm p-5 sm:p-6"
        }
      >
        {view === "options" ? (
          <>
            <DialogHeader>
              <DialogTitle>Customer Services</DialogTitle>
              <DialogDescription>
                Chagua namna ya kuwasiliana nasi.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3">
              <Button
                className="h-12 w-full justify-start"
                variant="outline"
                onClick={() => setView("chat")}
              >
                <MessageCircle data-icon="inline-start" />
                Chati nasi online
              </Button>
              <Button
                asChild
                className="h-12 w-full justify-start"
                variant="outline"
              >
                <a
                  href="sms:0743871339?body=Nielekeze%20kuhusu%20Moxera"
                  onClick={() => setOpen(false)}
                >
                  <MessageSquareText data-icon="inline-start" />
                  Normal SMS
                </a>
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <DialogHeader>
                <DialogTitle>Customer Service</DialogTitle>
                <DialogDescription>
                  Tuma ujumbe, picha au sauti. Timu yetu itakujibu hapa.
                </DialogDescription>
              </DialogHeader>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setView("options")}
              >
                Badili njia
              </Button>
            </div>
            <MessageList
              messages={messages.data ?? []}
              currentUserId={userId}
            />
            <Composer composer={composer} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const SOUND_PREF_KEY = "moxera-admin-sound";

export function CustomerSupportInbox({ adminId }: { adminId: string }) {
  const queryClient = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(SOUND_PREF_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [markingRead, setMarkingRead] = useState(false);
  const audioContext = useRef<AudioContext | null>(null);
  const soundOnRef = useRef(soundOn);
  const messagesQuery = useQuery({
    queryKey: ["support-admin-messages"],
    enabled: Boolean(supabase && adminId),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase!
        .from("moxera_support_messages")
        .select(
          "id,user_id,username,sender_id,sender_role,body,attachment_path,attachment_type,attachment_name,created_at,read_at",
        )
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      const messages = (data ?? []) as SupportMessage[];
      const userIds = [...new Set(messages.map((message) => message.user_id))];
      if (!userIds.length) return messages.reverse();
      const { data: users, error: usersError } = await supabase!
        .from("moxera_users")
        .select("id,username")
        .in("id", userIds);
      if (usersError) throw usersError;
      const usernames = new Map(
        (users ?? []).map((user) => [user.id, user.username]),
      );
      return messages
        .map((message) => ({
          ...message,
          username: usernames.get(message.user_id) ?? message.username,
        }))
        .reverse();
    },
  });
  const allMessages = useMemo(
    () => messagesQuery.data ?? [],
    [messagesQuery.data],
  );
  const conversations = useMemo(() => {
    const byUser = new Map<
      string,
      { latest: SupportMessage; unread: number }
    >();
    for (const message of allMessages) {
      const conversation = byUser.get(message.user_id);
      if (!conversation) {
        byUser.set(message.user_id, {
          latest: message,
          unread: message.sender_role === "user" && !message.read_at ? 1 : 0,
        });
        continue;
      }
      if (message.created_at > conversation.latest.created_at)
        conversation.latest = message;
      if (message.sender_role === "user" && !message.read_at)
        conversation.unread += 1;
    }
    return [...byUser.entries()]
      .map(([userId, conversation]) => ({
        userId,
        username: conversation.latest.username,
        latest: conversation.latest,
        unread: conversation.unread,
      }))
      .sort((a, b) => b.latest.created_at.localeCompare(a.latest.created_at));
  }, [allMessages]);
  const totalUnread = conversations.reduce(
    (total, conversation) => total + conversation.unread,
    0,
  );
  const selected =
    conversations.find(
      (conversation) => conversation.userId === selectedUserId,
    ) ?? null;
  const activeMessages = useMemo(
    () => allMessages.filter((message) => message.user_id === selectedUserId),
    [allMessages, selectedUserId],
  );
  const attachmentMessages = useMemo(
    () => activeMessages.filter((message) => message.attachment_path),
    [activeMessages],
  );
  const attachmentUrlsQuery = useQuery({
    queryKey: [
      "support-admin-attachments",
      selectedUserId,
      attachmentMessages.map((message) => message.id),
    ],
    enabled: Boolean(supabase && selectedUserId && attachmentMessages.length),
    staleTime: 55 * 60 * 1000,
    queryFn: async () => {
      const signedUrls = await Promise.all(
        attachmentMessages.map(async (message) => {
          const { data } = await supabase!.storage
            .from(BUCKET)
            .createSignedUrl(message.attachment_path!, 3600);
          return [message.id, data?.signedUrl ?? null] as const;
        }),
      );
      return Object.fromEntries(signedUrls);
    },
  });
  const selectedMessages = useMemo(
    () =>
      activeMessages.map((message) => ({
        ...message,
        attachment_url: attachmentUrlsQuery.data?.[message.id] ?? null,
      })),
    [activeMessages, attachmentUrlsQuery.data],
  );
  const composer = useMessageComposer(
    selected?.userId ?? "",
    selected?.username ?? "Customer",
    "admin",
    (sentMessage) => {
      queryClient.setQueryData<SupportMessage[]>(
        ["support-admin-messages"],
        (current = []) => {
          if (current.some((message) => message.id === sentMessage.id))
            return current;
          return [...current, sentMessage]
            .sort((a, b) => a.created_at.localeCompare(b.created_at))
            .slice(-500);
        },
      );
    },
  );

  async function markMessagesAsRead(userId?: string) {
    if (!supabase || markingRead) return;
    const unreadIds = allMessages
      .filter(
        (message) =>
          message.sender_role === "user" &&
          !message.read_at &&
          (!userId || message.user_id === userId),
      )
      .map((message) => message.id);
    if (!unreadIds.length) return;

    setMarkingRead(true);
    try {
      const readAt = new Date().toISOString();
      const { error } = await supabase
        .from("moxera_support_messages")
        .update({ read_at: readAt })
        .in("id", unreadIds);
      if (error) throw error;

      const unreadIdSet = new Set(unreadIds);
      queryClient.setQueryData<SupportMessage[]>(
        ["support-admin-messages"],
        (current) =>
          current?.map((message) =>
            unreadIdSet.has(message.id)
              ? { ...message, read_at: readAt }
              : message,
          ),
      );
      toast.success(
        userId
          ? "Ujumbe umewekwa kuwa umesomwa."
          : "Ujumbe wote umewekwa kuwa umesomwa.",
      );
    } catch {
      toast.error("Imeshindikana kuweka ujumbe kuwa umesomwa.");
    } finally {
      setMarkingRead(false);
    }
  }

  useEffect(() => {
    soundOnRef.current = soundOn;
    try {
      window.localStorage.setItem(SOUND_PREF_KEY, soundOn ? "1" : "0");
    } catch {
      /* Storage may be unavailable in private mode. */
    }
  }, [soundOn]);

  useEffect(() => {
    if (!soundOn) return;
    const unlock = () => {
      const context = ensureAudioContext();
      void context?.resume().catch(() => undefined);
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [soundOn]);

  function ensureAudioContext() {
    if (typeof window === "undefined" || !("AudioContext" in window))
      return null;
    try {
      audioContext.current = audioContext.current ?? new AudioContext();
      return audioContext.current;
    } catch {
      return null;
    }
  }

  function playIncomingChime() {
    const context = ensureAudioContext();
    if (!context) return;
    try {
      void context.resume().catch(() => undefined);
      const start = context.currentTime + 0.01;
      [880, 660, 990].forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const at = start + index * 0.16;
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, at);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.2, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.16);
      });
    } catch {
      /* Audio may be blocked until the admin interacts with the page. */
    }
    try {
      navigator.vibrate?.([120, 60, 120]);
    } catch {
      /* Vibration is optional. */
    }
  }

  async function showSystemNotification(title: string, body: string) {
    if (
      typeof Notification === "undefined" ||
      Notification.permission !== "granted" ||
      !document.hidden
    )
      return;
    try {
      const registration =
        "serviceWorker" in navigator
          ? await navigator.serviceWorker.getRegistration()
          : undefined;
      if (registration) {
        await registration.showNotification(title, { body });
        return;
      }
      new Notification(title, { body });
    } catch {
      /* Mobile Chrome only allows notifications through a service worker. */
    }
  }

  const alertHandlers = useRef({ playIncomingChime, showSystemNotification });
  alertHandlers.current = { playIncomingChime, showSystemNotification };

  useEffect(() => {
    if (!supabase || !adminId) return;
    const channel = supabase
      .channel(`support-admin-inbox-${adminId}-${Date.now()}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "moxera_support_messages" },
        (payload) => {
          const changed = payload.new as SupportMessage;
          queryClient.setQueryData<SupportMessage[]>(
            ["support-admin-messages"],
            (current) => {
              if (!current) return current;
              if (payload.eventType === "UPDATE")
                return current.map((message) =>
                  message.id === changed.id
                    ? { ...message, ...changed }
                    : message,
                );
              if (
                payload.eventType !== "INSERT" ||
                current.some((message) => message.id === changed.id)
              )
                return current;
              return [...current, changed]
                .sort((a, b) => a.created_at.localeCompare(b.created_at))
                .slice(-500);
            },
          );
          if (payload.eventType !== "INSERT" || changed.sender_role !== "user")
            return;
          toast.info("Ujumbe mpya kutoka kwa mteja");
          if (!soundOnRef.current) return;
          alertHandlers.current.playIncomingChime();
          void alertHandlers.current.showSystemNotification(
            `Ujumbe mpya kutoka @${changed.username ?? "mteja"}`,
            changed.body || "Ametuma kiambatisho cha sauti/picha.",
          );
        },
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [adminId, queryClient]);

  useEffect(() => {
    if (!supabase || !selectedUserId) return;
    const unreadIds = activeMessages
      .filter((message) => message.sender_role === "user" && !message.read_at)
      .map((message) => message.id);
    if (!unreadIds.length) return;
    const readAt = new Date().toISOString();
    void supabase
      .from("moxera_support_messages")
      .update({ read_at: readAt })
      .in("id", unreadIds)
      .then(({ error }) => {
        if (error) {
          toast.error("Imeshindikana kuweka ujumbe kuwa umesomwa.");
          return;
        }
        const unreadIdSet = new Set(unreadIds);
        queryClient.setQueryData<SupportMessage[]>(
          ["support-admin-messages"],
          (current) =>
            current?.map((message) =>
              unreadIdSet.has(message.id)
                ? { ...message, read_at: readAt }
                : message,
            ),
        );
      });
  }, [activeMessages, queryClient, selectedUserId]);

  async function enableNotifications() {
    const context = ensureAudioContext();
    try {
      await context?.resume();
    } catch {
      /* Resume can fail on some browsers; the next tap retries it. */
    }
    setSoundOn(true);
    playIncomingChime();
    toast.success("Sauti ya ujumbe mpya imewashwa.");
    try {
      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "default"
      )
        await Notification.requestPermission();
    } catch {
      /* Notification permission is optional; sound still works. */
    }
  }

  return (
    <section className="mt-4 rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">Customer Service Inbox</h2>
          <p className="text-sm text-muted-foreground">
            Jibu ujumbe wa wateja moja kwa moja.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={totalUnread === 0 || markingRead}
            onClick={() => void markMessagesAsRead()}
          >
            Mark all as read
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              soundOn ? setSoundOn(false) : void enableNotifications()
            }
          >
            {soundOn ? (
              <Volume2 data-icon="inline-start" />
            ) : (
              <VolumeX data-icon="inline-start" />
            )}
            {soundOn ? "Sauti imewashwa" : "Washa arifa za sauti"}
          </Button>
        </div>
      </div>
      <div className="mt-4 grid min-h-[440px] overflow-hidden rounded-xl border md:grid-cols-[220px_minmax(0,1fr)]">
        <aside
          className="max-h-48 overflow-y-auto border-b bg-muted/30 md:max-h-[560px] md:border-b-0 md:border-r"
          aria-label="Mazungumzo ya wateja"
        >
          {messagesQuery.isLoading ? (
            <p className="p-4 text-sm text-muted-foreground">
              Inapakia mazungumzo…
            </p>
          ) : conversations.length ? (
            conversations.map((conversation) => (
              <div key={conversation.userId} className="border-b">
                <button
                  type="button"
                  onClick={() => setSelectedUserId(conversation.userId)}
                  className={`flex w-full flex-col gap-1 px-3 py-3 text-left transition-colors hover:bg-muted ${selectedUserId === conversation.userId ? "bg-muted" : "bg-card"}`}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">
                    <span className="truncate">@{conversation.username}</span>
                    {conversation.unread > 0 && (
                      <span className="rounded-full bg-destructive px-2 text-xs text-destructive-foreground">
                        {conversation.unread}
                      </span>
                    )}
                  </span>
                  <span className="w-full truncate text-xs text-muted-foreground">
                    {conversation.latest.body ||
                      (conversation.latest.attachment_type?.startsWith("audio/")
                        ? "Ujumbe wa sauti"
                        : "Picha")}
                  </span>
                  <time
                    className="text-[10px] text-muted-foreground"
                    dateTime={conversation.latest.created_at}
                  >
                    {new Date(conversation.latest.created_at).toLocaleString()}
                  </time>
                </button>
                {conversation.unread > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mx-2 mb-2 h-8"
                    disabled={markingRead}
                    aria-label={`Mark messages from @${conversation.username} as read`}
                    onClick={() => void markMessagesAsRead(conversation.userId)}
                  >
                    Mark as read
                  </Button>
                )}
              </div>
            ))
          ) : (
            <p className="p-4 text-sm text-muted-foreground">
              Bado hakuna ujumbe wa wateja.
            </p>
          )}
        </aside>
        <div className="flex min-h-[380px] min-w-0 flex-col gap-3 p-3 md:min-h-[560px] md:p-4">
          {messagesQuery.isError && (
            <p role="alert" className="text-sm text-destructive">
              Imeshindikana kupakia ujumbe. {messagesQuery.error.message}
            </p>
          )}
          {selected ? (
            <>
              <div className="flex items-center gap-2 border-b pb-3">
                <Bell className="size-4 text-primary" />
                <div>
                  <p className="text-sm font-bold">@{selected.username}</p>
                  <p className="text-xs text-muted-foreground">
                    Mazungumzo ya mteja
                  </p>
                </div>
              </div>
              <MessageList
                messages={selectedMessages}
                currentUserId={adminId}
                currentLabel="Customer Service"
              />
              <Composer composer={composer} />
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-center text-sm text-muted-foreground">
              Chagua mazungumzo ili ujibu mteja.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
