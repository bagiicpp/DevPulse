import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ease } from "@/lib/motion";
import { toast } from "sonner";
import axios from "axios";
import { useSearchParams } from "react-router";
import { isRepositoryName, readDefaultRepository } from "@/lib/preferences";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { AuthState } from "@/hooks/use-session";
import { RepositoryPicker } from "@/components/repository-picker";
import { AnalysisResult } from "@/components/analysis-result";
import { requestError, type AIResponse } from "@/lib/analysis";
import { responseWordCount, revealResponse } from "@/lib/chat-reveal";
import { Textarea } from "@/components/ui/textarea";

// Answerable from file names and README, which is all devy sees.
const starters = [
  "How is this project structured?",
  "Where should a new contributor start?",
  "What is missing from the README?",
];

/** Three dots breathing in sequence while devy works. */
function Thinking() {
  return (
    <motion.div
      role="status"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{ duration: 0.35, ease }}
      className="flex items-center gap-3 text-sm text-muted-foreground"
    >
      <span className="flex gap-1" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="size-1.5 rounded-full bg-foreground"
            animate={{ opacity: [0.2, 1, 0.2] }}
            transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.18, ease: "easeInOut" }}
          />
        ))}
      </span>
      devy is reading repository context and thinking…
    </motion.div>
  );
}

type Message = {
  role: "user" | "assistant";
  content: string | AIResponse;
};

function ChatReply({ response, animate, onComplete }: {
  response: AIResponse;
  animate: boolean;
  onComplete: () => void;
}) {
  const [visibleWords, setVisibleWords] = useState(0);

  useEffect(() => {
    if (!animate) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (preference.matches) {
      onComplete();
      return;
    }
    const total = responseWordCount(response);
    const start = performance.now();
    // Keep long replies from spending more than six seconds in the reveal.
    const wordsPerMs = Math.max(0.05, total / 6000);
    const timer = window.setInterval(() => {
      const count = Math.min(total, Math.ceil((performance.now() - start) * wordsPerMs));
      setVisibleWords(count);
      if (count >= total) onComplete();
    }, 40);
    const reduceMotion = () => { if (preference.matches) onComplete(); };
    preference.addEventListener("change", reduceMotion);
    return () => {
      window.clearInterval(timer);
      preference.removeEventListener("change", reduceMotion);
    };
  }, [response, animate, onComplete]);

  return (
    <article aria-label="devy response" className="space-y-3">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <p className="font-serif text-base italic">devy</p>
        {animate && <Button type="button" variant="ghost" onClick={onComplete}>Show full response</Button>}
      </div>
      <AnalysisResult response={animate ? revealResponse(response, visibleWords) : response} />
    </article>
  );
}

export function AIChat({ auth }: { auth: AuthState }) {
  const [params] = useSearchParams();
  const [repository, setRepository] = useState(() => params.get("repository") ?? readDefaultRepository());
  const [question, setQuestion] = useState(() => params.get("question") ?? "");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [typing, setTyping] = useState(false);
  const busy = loading || typing;
  const finishReply = useCallback(() => setTyping(false), []);
  const latest = useRef<HTMLDivElement>(null);
  const questionField = useRef<HTMLTextAreaElement>(null);

  // Bring each new exchange into view, starting at the question that prompted it.
  useEffect(() => {
    if (messages.length) latest.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [messages.length]);

  async function sendMessage() {
    if (!repository.trim() || !question.trim() || busy) return;

    if (!isRepositoryName(repository.trim())) {
      toast.error("Use the format owner/repository.");
      return;
    }
    const currentQuestion = question.trim();

    setLoading(true);

    try {
      const { data } = await axios.post<AIResponse>(
        "/api/chat",
        { repository: repository.trim(), question: currentQuestion },
        { timeout: 75_000 },
      );

      setTyping(true);
      setMessages((prev) => [
        ...prev,
        { role: "user", content: currentQuestion },
        { role: "assistant", content: data },
      ]);
      setQuestion("");
    } catch (error) {
      toast.error(requestError(error));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-1 flex-col gap-6">
      <div>
        <h1 className="text-4xl leading-none font-normal tracking-[-0.04em] md:text-5xl">
          Chat with devy
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Ask devy about your project using its GitHub file names and README as context.
        </p>
      </div>

      <RepositoryPicker user={auth.user} value={repository} onChange={(value) => { setRepository(value); setMessages([]); }} disabled={busy} />

      <div
        role="log"
        aria-label="Chat messages"
        aria-busy={busy}
        className="flex min-h-48 flex-1 flex-col gap-4 overflow-y-auto"
      >
        {messages.length === 0 && !loading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.15 }}
            className="flex flex-1 flex-col items-center justify-center gap-5 py-8 text-center"
          >
            <p className="font-serif text-2xl italic tracking-tight">What would you like to know?</p>
            <ul className="flex flex-wrap justify-center gap-2" aria-label="Suggested questions">
              {starters.map((starter, i) => (
                <motion.li
                  key={starter}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease, delay: 0.25 + i * 0.07 }}
                >
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 px-4"
                    disabled={busy}
                    onClick={() => { setQuestion(starter); questionField.current?.focus(); }}
                  >
                    {starter}
                  </Button>
                </motion.li>
              ))}
            </ul>
          </motion.div>
        )}

        {messages.map((message, index) => (
          <motion.div
            key={index}
            ref={index === messages.length - 2 ? latest : undefined}
            initial={{ opacity: 0, y: 12, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ duration: 0.5, ease, delay: message.role === "assistant" ? 0.12 : 0 }}
            className={message.role === "user" ? "ml-auto max-w-[85%] scroll-mt-4" : "mr-auto w-full"}
          >
          <Card className={message.role === "user" ? "bg-muted ring-0" : undefined}>
            <CardContent className="space-y-3 text-sm wrap-anywhere">
              {typeof message.content === "string" ? (
                <p>{message.content}</p>
              ) : (
                <ChatReply response={message.content} animate={typing && index === messages.length - 1} onComplete={finishReply} />
              )}
            </CardContent>
          </Card>
          </motion.div>
        ))}

        <AnimatePresence>{loading && <Thinking />}</AnimatePresence>
      </div>

      <form className="space-y-3 border-t pt-4" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
        <label htmlFor="question" className="text-sm font-medium">
          Your question
        </label>
        <Textarea
          ref={questionField}
          id="question"
          placeholder="Ask devy about this project…"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!event.repeat) event.currentTarget.form?.requestSubmit();
            }
          }}
          disabled={busy}
          aria-describedby="question-hint"
          rows={3}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p id="question-hint" className="text-xs text-muted-foreground">Enter to send · Shift + Enter for a new line</p>
          <Button
            type="submit"
            disabled={!repository.trim() || !question.trim() || busy}
          >
            {loading ? "Thinking…" : typing ? "Writing…" : "Send message"}
          </Button>
        </div>
      </form>
    </div>
  );
}
