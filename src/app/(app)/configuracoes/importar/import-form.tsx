"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import { importCsvAction } from "./actions";

const TEMPLATES = {
  clientes: {
    filename: "modelo-clientes.csv",
    content:
      "Nome;Telefone;E-mail;Opt-in\r\n" +
      "Maria Silva;(11) 99999-0000;maria@exemplo.com;Sim\r\n" +
      "João Souza;(11) 98888-0000;;Não\r\n",
  },
  produtos: {
    filename: "modelo-produtos.csv",
    content:
      "Nome;Código;Descrição;Estoque mínimo;Custo;Preço;Fornecedor;Quantidade inicial\r\n" +
      "Óleo lubrificante 5W30;OLEO-5W30;Frasco de 1 litro;5;28,50;49,90;Distribuidora Exemplo;12\r\n" +
      "Filtro de óleo;FILTRO-01;;3;12,00;25,00;;0\r\n",
  },
} as const;

type ImportKind = keyof typeof TEMPLATES;

export function ImportCsvForm() {
  const [state, formAction, pending] = useActionState(importCsvAction, {} as ActionState);
  const [kind, setKind] = useState<ImportKind>("clientes");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state.success]);

  function downloadTemplate() {
    const template = TEMPLATES[kind];
    const blob = new Blob([`\uFEFF${template.content}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = template.filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const details = state.details ?? [];

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Tipo de importação"
          htmlFor="import-kind"
          hint="Clientes e produtos usam colunas diferentes."
        >
          <Select
            id="import-kind"
            name="kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as ImportKind)}
          >
            <option value="clientes">Clientes</option>
            <option value="produtos">Produtos</option>
          </Select>
        </Field>
        <Field
          label="Arquivo CSV"
          htmlFor="import-file"
          hint="Até 512 KB e 500 linhas por arquivo. Separador ; ou ,."
        >
          <input
            id="import-file"
            name="file"
            type="file"
            accept=".csv,text/csv"
            required
            className="block w-full cursor-pointer rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] text-slate-700 file:mr-2 file:rounded-md file:border-0 file:bg-surface file:px-2.5 file:py-1 file:text-[11.5px] file:font-medium file:text-ink hover:file:bg-[#eaeef5]"
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          <Upload size={13} aria-hidden />
          {pending ? "Importando..." : "Importar CSV"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={downloadTemplate} disabled={pending}>
          <Download size={13} aria-hidden />
          Baixar modelo ({kind})
        </Button>
      </div>

      <ActionFeedback state={state} />

      {details.length > 0 ? (
        <div
          className="max-h-64 overflow-y-auto rounded-lg border border-line bg-surface px-3 py-2"
          role={state.error ? "alert" : "status"}
        >
          <p className="mb-1 text-[11.5px] font-medium text-ink">Ocorrências do arquivo</p>
          <ul className="space-y-0.5 text-[11.5px] leading-relaxed text-muted">
            {details.map((detail, index) => (
              <li key={`${index}-${detail}`}>{detail}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}
