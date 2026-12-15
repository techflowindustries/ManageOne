"use client";

import { useState } from "react";
import { Sparkles, Loader2 } from "lucide-react";

export type GmailMessageAnalysisResult = {
  summary: string;
  category: "Financeiro" | "Clientes" | "Suporte" | "Parcerias" | "Outros";
  priority: "Alta" | "Normal";
  nextAction: string;
  replyDraft: string;
  requiresReply: boolean;
};

export function GmailMessageAnalysis({
  messageId,
  onAnalysis,
}: {
  messageId: string;
  onAnalysis?: (analysis: GmailMessageAnalysisResult) => void;
}) {
  const [analysis, setAnalysis] = useState<GmailMessageAnalysisResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function analyze() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/gmail/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId }),
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Não foi possível analisar.");
      const result = payload.analysis as GmailMessageAnalysisResult;
      setAnalysis(result);
      onAnalysis?.(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao analisar o e-mail.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-3">
      {!analysis ? (
        <button type="button" onClick={analyze} disabled={loading} className="inline-flex items-center gap-2 rounded-md border border-line bg-white px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50 disabled:opacity-60">
          {loading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {loading ? "Analisando..." : "Analisar com IA"}
        </button>
      ) : (
        <div className="space-y-2 rounded-lg border border-line bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-ink">Análise da IA</span>
            <span className={analysis.requiresReply ? "rounded-full bg-amber-50 px-2 py-1 font-medium text-amber-800" : "rounded-full bg-emerald-50 px-2 py-1 font-medium text-emerald-800"}>{analysis.requiresReply ? "Precisa de resposta" : "Não precisa de resposta"}</span>
            <span className="rounded-full bg-white px-2 py-1 text-slate-700">{analysis.category}</span>
            <span className={analysis.priority === "Alta" ? "rounded-full bg-rose-50 px-2 py-1 font-medium text-rose-700" : "rounded-full bg-white px-2 py-1 text-slate-600"}>{analysis.priority === "Alta" ? "Prioridade alta" : "Prioridade normal"}</span>
          </div>
          <p className="text-sm leading-relaxed text-ink">{analysis.summary}</p>
          <p className="text-xs leading-relaxed text-muted"><strong>Próxima ação sugerida:</strong> {analysis.nextAction}</p>
          <div className="space-y-2 rounded-md border border-line bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs text-ink">Resposta sugerida (rascunho)</strong>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(analysis.replyDraft)}
                className="text-xs font-medium text-brand underline underline-offset-2"
              >
                Copiar resposta
              </button>
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{analysis.replyDraft}</p>
            <p className="text-[11px] text-muted">Revise as informações antes de usar. Esta resposta não foi enviada.</p>
          </div>
          <button type="button" onClick={analyze} disabled={loading} className="text-xs font-medium text-brand underline underline-offset-2 disabled:opacity-60">{loading ? "Atualizando..." : "Refazer análise"}</button>
        </div>
      )}
      {error ? <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p> : null}
    </div>
  );
}
