/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Market Hub ERP - Voice Input Button
 * Micro-button component placed inside or beside input fields to activate voice typing.
 */

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, AudioLines, Check, LoaderCircle, Mic } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FieldSize } from "@/design/styles";
import { useSpeechToText } from "@/hooks/use-speech-to-text";
import { normalizeVoiceSearchQuery } from "@/lib/voice/arabic-voice-normalizer";

export interface VoiceInputButtonProps {
  /** Called when the user confirms their spoken text */
  onTranscript: (text: string) => void;
  /** Label of the target field for display inside the recording dialog */
  fieldLabel?: string;
  /** Current value of the input if user wants to append or edit */
  currentValue?: string;
  /** Size variant matching FieldInput ('sm', 'md', 'lg') */
  size?: FieldSize;
  /** Disabled state */
  disabled?: boolean;
  className?: string;
  /** Language tag (default 'ar-SA') */
  lang?: string;
  /** Custom title/tooltip */
  title?: string;
  /** Replaces the field value and strips speech-engine punctuation at the end. */
  searchMode?: boolean;
}

export function VoiceInputButton({
  onTranscript,
  currentValue = "",
  size = "md",
  disabled = false,
  className,
  lang = "ar-SA",
  title = "إدخال صوتي (تحويل الكلام إلى نص)",
  searchMode = false,
}: VoiceInputButtonProps) {
  const [sessionActive, setSessionActive] = useState(false);
  const initialValueRef = useRef("");
  const transcriptRef = useRef("");

  const { status, fullTranscript, error, startListening, stopListening, reset } = useSpeechToText({
    lang,
    continuous: true,
    interimResults: true,
    normalizeArabic: true,
    normalizeDigits: true,
    convertPunctuation: !searchMode,
    onTranscriptChange: (transcript) => {
      transcriptRef.current = transcript;
      const cleanTranscript = searchMode ? normalizeVoiceSearchQuery(transcript) : transcript;
      const base = searchMode ? "" : initialValueRef.current.trim();
      onTranscript(
        base && cleanTranscript ? `${base} ${cleanTranscript}` : base || cleanTranscript,
      );
    },
  });

  const sizeClasses: Record<FieldSize, string> = {
    sm: "h-6 w-6 p-1",
    md: "h-7 w-7 p-1.5",
    lg: "h-8 w-8 p-2",
  };

  const iconSizes: Record<FieldSize, string> = {
    sm: "h-3.5 w-3.5",
    md: "h-4 w-4",
    lg: "h-4.5 w-4.5",
  };

  const finish = () => {
    stopListening();
    const transcript = transcriptRef.current || fullTranscript;
    const cleanTranscript = searchMode ? normalizeVoiceSearchQuery(transcript) : transcript.trim();
    const base = searchMode ? "" : initialValueRef.current.trim();
    if (cleanTranscript) {
      onTranscript(base ? `${base} ${cleanTranscript}` : cleanTranscript);
    }
    setSessionActive(false);
    reset();
  };

  const cancel = () => {
    stopListening();
    onTranscript(initialValueRef.current);
    transcriptRef.current = "";
    setSessionActive(false);
    reset();
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  useEffect(() => {
    if (!sessionActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sessionActive]);

  const begin = () => {
    initialValueRef.current = currentValue;
    transcriptRef.current = "";
    reset();
    setSessionActive(true);
    startListening();
  };

  const isPending = status === "requesting_permission";
  const hasTranscript = Boolean(transcriptRef.current || fullTranscript);
  const label =
    error?.message ??
    (sessionActive
      ? hasTranscript
        ? "إنهاء البحث الصوتي واعتماد النص"
        : "جارٍ الاستماع؛ اضغط لإنهاء البحث الصوتي"
      : title);

  return (
    <button
      type="button"
      tabIndex={-1}
      disabled={disabled}
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled) return;
        if (sessionActive) finish();
        else begin();
      }}
      title={label}
      aria-label={label}
      aria-pressed={sessionActive}
      className={cn(
        "pointer-events-auto inline-flex items-center justify-center rounded-full text-muted-foreground",
        "transition-all duration-150 ease-out",
        "hover:bg-primary/15 hover:text-primary active:scale-90",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
        "disabled:pointer-events-none disabled:opacity-40",
        sessionActive && "bg-primary/15 text-primary ring-1 ring-primary/30",
        error && "text-destructive",
        sizeClasses[size],
        className,
      )}
    >
      {error ? (
        <AlertCircle className={iconSizes[size]} />
      ) : isPending ? (
        <LoaderCircle className={cn(iconSizes[size], "animate-spin")} />
      ) : sessionActive ? (
        hasTranscript ? (
          <Check className={iconSizes[size]} />
        ) : (
          <AudioLines className={cn(iconSizes[size], "animate-pulse")} />
        )
      ) : (
        <Mic className={cn(iconSizes[size], "transition-transform group-hover:scale-110")} />
      )}
    </button>
  );
}
