"use client";

import { useMemo, useState } from "react";
import { ExternalLink, Inbox } from "lucide-react";
import { GmailMessageAnalysis, type GmailMessageAnalysisResult } from "@/components/admin/gmail-message-analysis";

type InboxMessage = {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  receivedAt: string | null;
  category: "Financeiro" | "Clientes" | "Suporte" | "Parcerias" | "Outros";
  priority: "Alta" | "Normal";
};

type Filter = "all" | "reply" | "high";

function formatDate(value: string | null): string {
  if (!value) return "Data indisponível";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data indisponível";
  return date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function GmailInboxList({ messages }: { messages: InboxMessage[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [analyses, setAnalyses] = useState<Record<string, GmailMessageAnalysisResult>>({});

  function handleAnalysis(messageId: string, analysis: GmailMessageAnalysisResult) {
    setAnalyses((current) => ({ ...current, [messageId]: analysis }));
  }

  const needsReplyCount = Object.values(analyses).filter((item) => item.requiresReply).length;
  const highPriorityCount = messages.filter((item) => item.priority === "Alta").length;

  const visibleMessages = useMemo(() => {
    const filtered = messages.filter((message) => {
      if (filter === "reply") return analyses[message.id]?.requiresReply === true;
      if (filter === "high") return message.priority === "Alta" || analyses[message.id]?.priority === "Alta";
      return true;
    });
    return [...filtered].sort((a, b) => {
      const aReply = analyses[a.id]?.requiresReply ? 1 : 0;
      const bReply = analyses[b.id]?.requiresReply ? 1 : 0;
      if (aReply !== bReply) return bReply - aReply;
      const aHigh = a.priority === "Alta" || analyses[a.id]?.priority === "Alta" ? 1 : 0;
      const bHigh = b.priority === "Alta" || analyses[b.id]?.priority === "Alta" ? 1 : 0;
      return bHigh - aHigh;
    });
  }, [messages, filter, analyses]);

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: "all", label: "Todos", count: messages.length },
    { id: "reply", label: "Precisam de resposta", count: needsReplyCount },
    { id: "high", label: "Prioridade alta", count: highPriorityCount },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" aria-label="Filtros da caixa de entrada">
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            aria-pressed={filter === item.id}
            className={filter === item.id
              ? "rounded-full border border-brand bg-brand px-3 py-1.5 text-xs font-semibold text-white"
              : "rounded-full border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-slate-50"}
          >
            {item.label} ({item.count})
          </button>
        ))}
      </div>
      {filter === "reply" ? (
        <p className="text-xs text-muted">Este filtro considera apenas mensagens já analisadas pela IA nesta sessão. Analise uma mensagem para incluí-la nesta lista.</p>
      ) : null}
      {visibleMessages.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">
          {filter === "reply" ? "Nenhuma mensagem analisada que precise de resposta." : "Nenhuma mensagem corresponde a este filtro."}
        </p>
      ) : (
        visibleMessages.map((message, index) => (
          <div key={message.id} className={`space-y-2 py-4 ${index ? "border-t border-line" : ""}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-muted">{message.from}</p>
                <h3 className="mt-1 break-words text-sm font-semibold text-ink">{message.subject}</h3>
              </div>
              <span className="shrink-0 text-xs text-muted">{formatDate(message.receivedAt)}</span>
            </div>
            <p className="text-sm leading-relaxed text-muted">{message.snippet || "Sem prévia disponível."}</p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700">{message.category}</span>
              <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${message.priority === "Alta" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}>{message.priority === "Alta" ? "Prioridade alta" : "Normal"}</span>
              {analyses[message.id] ? (
                <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${analyses[message.id].requiresReply ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>
                  {analyses[message.id].requiresReply ? "Precisa de resposta" : "Não precisa de resposta"}
                </span>
              ) : null}
              <a href={`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(message.id)}`} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                Abrir no Gmail <ExternalLink size={12} />
              </a>
            </div>
            <GmailMessageAnalysis messageId={message.id} onAnalysis={(analysis) => handleAnalysis(message.id, analysis)} />
          </div>
        ))
      )}
      <p className="flex items-center gap-1 text-[11px] text-muted"><Inbox size={12} /> A ordem prioriza mensagens sinalizadas pela IA como pendentes de resposta e, em seguida, as de prioridade alta.</p>
    </div>
  );
}
