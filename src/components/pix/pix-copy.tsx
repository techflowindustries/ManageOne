"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PIX_CODE } from "@/lib/config";

export function PixCopy({ code = PIX_CODE }: { code?: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);

  async function copy() {
    setError(false);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        const area = document.createElement("textarea");
        area.value = code;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(area);
        if (!ok) throw new Error("copy failed");
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 4000);
    } catch {
      setError(true);
    }
  }

  return (
    <div>
      <div className="rounded-lg border border-line bg-[#fbfcfe] p-3">
        <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">Pix copia e cola</p>
        <p className="mt-1.5 select-all break-all font-mono text-[10.5px] leading-relaxed text-slate-600">{code}</p>
      </div>

      <Button type="button" onClick={copy} size="md" variant={copied ? "outline" : "primary"} className="mt-3 w-full">
        {copied ? (
          <>
            <Check size={15} className="text-success" aria-hidden /> Código copiado
          </>
        ) : (
          <>
            <Copy size={15} aria-hidden /> Copiar chave
          </>
        )}
      </Button>

      {copied ? (
        <p className="mt-2 text-center text-[11.5px] font-medium text-success" role="status">
          Código Pix copiado para a área de transferência.
        </p>
      ) : null}

      {error ? (
        <p className="mt-2 text-center text-[11.5px] text-danger" role="alert">
          Não foi possível copiar automaticamente. Selecione o código acima e copie manualmente.
        </p>
      ) : null}
    </div>
  );
}
