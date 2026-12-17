import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Download, FileSpreadsheet, Upload } from "lucide-react";
import { requireManager } from "@/lib/auth/guards";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ImportCsvForm } from "./import-form";

export const metadata: Metadata = { title: "Importar CSV" };

export default async function ImportPage() {
  // A página só é acessível a proprietário/administrador; a action repete a guarda.
  await requireManager();

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="Importar CSV"
        description="Carga em lote de clientes e produtos a partir de um arquivo CSV."
        actions={
          <Link
            href="/configuracoes"
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-strong hover:underline"
          >
            <ArrowLeft size={13} aria-hidden /> Configurações
          </Link>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload size={15} className="text-muted" aria-hidden /> Enviar arquivo
          </CardTitle>
          <span className="text-[11.5px] text-muted">Máximo de 500 linhas e 512 KB</span>
        </CardHeader>
        <CardBody>
          <ImportCsvForm />
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileSpreadsheet size={15} className="text-muted" aria-hidden /> Regras da importação
          </CardTitle>
        </CardHeader>
        <CardBody className="space-y-2 text-[12px] leading-relaxed text-muted">
          <p>
            A primeira linha do arquivo deve ser o cabeçalho. O separador pode ser{" "}
            <code className="font-mono text-[11px] text-ink">;</code> ou{" "}
            <code className="font-mono text-[11px] text-ink">,</code>; campos com ponto e vírgula devem ficar entre
            aspas.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong className="font-medium text-ink">Clientes:</strong> colunas Nome (obrigatória), Telefone,
              E-mail e Opt-in (Sim/Não). Clientes com e-mail ou telefone já cadastrado são ignorados.
            </li>
            <li>
              <strong className="font-medium text-ink">Produtos:</strong> colunas Nome (obrigatória), Código,
              Descrição, Estoque mínimo, Custo, Preço, Fornecedor e Quantidade inicial. Produtos com código já
              cadastrado são ignorados; quantidade inicial maior que zero gera uma entrada de estoque.
            </li>
            <li>Linhas com erro são informadas com o número da linha e não interrompem as demais.</li>
            <li>Nenhum registro existente é sobrescrito ou excluído.</li>
          </ul>
          <p className="flex flex-wrap items-center gap-1.5 pt-1">
            <Download size={13} aria-hidden />
            Para exportar os dados atuais em CSV, use{" "}
            <Link href="/relatorios" className="font-medium text-brand-strong hover:underline">
              Relatórios → Exportar
            </Link>
            .
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
