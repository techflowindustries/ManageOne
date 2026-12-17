import type { Metadata } from "next";
import Link from "next/link";
import { Download, FileText, FolderOpen, AlertTriangle } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, toDateKey, zonedDateTimeToUtc } from "@/lib/format";
import { documentCategoryLabel } from "@/lib/labels";
import { parsePage } from "@/lib/pagination";
import { deleteDocumentAction } from "./actions";
import { UploadDocumentForm } from "./upload-form";

export const metadata: Metadata = { title: "Documentos" };

type SearchParams = Promise<{ page?: string }>;

const PAGE_SIZE = 20;
const EXPIRY_WARNING_DAYS = 30;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default async function DocumentsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("DOCUMENTOS");
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const canManage = isManager(session.membership.role);
  const page = parsePage(params.page);

  const todayStart = zonedDateTimeToUtc(toDateKey(new Date()), "00:00");
  const warningLimit = new Date(todayStart.getTime() + EXPIRY_WARNING_DAYS * 24 * 60 * 60 * 1000);

  const [documents, total, sizeAgg, expiringSoon, expired] = await Promise.all([
    db.document.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        title: true,
        category: true,
        description: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        expiryDate: true,
        createdAt: true,
        createdBy: { select: { name: true } },
      },
    }),
    db.document.count({ where: { companyId } }),
    db.document.aggregate({ where: { companyId }, _sum: { sizeBytes: true } }),
    db.document.count({
      where: { companyId, expiryDate: { gte: todayStart, lte: warningLimit } },
    }),
    db.document.count({ where: { companyId, expiryDate: { lt: todayStart } } }),
  ]);

  const totalBytes = sizeAgg._sum.sizeBytes ?? 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Documentos"
        description="Arquivos da empresa com controle de acesso por sessão e empresa."
      />

      {!canManage ? (
        <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[12px] text-muted">
          Seu perfil pode consultar e baixar documentos. Envio e exclusão são restritos a proprietário ou administrador.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Documentos" value={String(total)} tone="brand" />
        <StatTile label="Armazenamento" value={formatFileSize(totalBytes)} hint="Soma dos arquivos" />
        <StatTile
          label={`Vencem em ${EXPIRY_WARNING_DAYS} dias`}
          value={String(expiringSoon)}
          tone={expiringSoon > 0 ? "warning" : "success"}
        />
        <StatTile label="Vencidos" value={String(expired)} tone={expired > 0 ? "danger" : "success"} />
      </div>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FolderOpen size={15} className="text-muted" aria-hidden /> Enviar documento
            </CardTitle>
          </CardHeader>
          <CardBody>
            <UploadDocumentForm />
          </CardBody>
        </Card>
      ) : null}

      <Card>
        {documents.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="Nenhum documento"
            description="Contratos, notas fiscais e arquivos de RH enviados ficam disponíveis aqui."
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Documento</TH>
                  <TH>Categoria</TH>
                  <TH>Arquivo</TH>
                  <TH>Validade</TH>
                  <TH>Enviado</TH>
                  <TH className="text-right">Ações</TH>
                </TR>
              </THead>
              <TBody>
                {documents.map((document) => {
                  const isExpired = document.expiryDate !== null && document.expiryDate < todayStart;
                  const isExpiringSoon =
                    document.expiryDate !== null && !isExpired && document.expiryDate <= warningLimit;
                  return (
                    <TR key={document.id}>
                      <TD>
                        <p className="font-medium text-ink">{document.title}</p>
                        {document.description ? (
                          <p className="mt-0.5 text-[11px] text-muted">{document.description}</p>
                        ) : null}
                      </TD>
                      <TD>
                        <Badge tone="navy">{documentCategoryLabel[document.category]}</Badge>
                      </TD>
                      <TD className="text-muted">
                        <p className="max-w-[220px] truncate text-[12px] text-ink">{document.fileName}</p>
                        <p className="mt-0.5 text-[11px]">{formatFileSize(document.sizeBytes)}</p>
                      </TD>
                      <TD className="whitespace-nowrap">
                        {document.expiryDate ? (
                          <span className={isExpired ? "font-medium text-danger" : isExpiringSoon ? "font-medium text-warning" : "text-muted"}>
                            {formatDate(document.expiryDate)}
                            {isExpired ? " (vencido)" : isExpiringSoon ? " (próximo)" : ""}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </TD>
                      <TD className="whitespace-nowrap text-muted">
                        <p>{formatDate(document.createdAt)}</p>
                        <p className="text-[11px]">{document.createdBy.name}</p>
                      </TD>
                      <TD>
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/api/documents/${document.id}`}
                            className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-surface"
                          >
                            <Download size={12} aria-hidden /> Baixar
                          </Link>
                          {canManage ? (
                            <form action={deleteDocumentAction}>
                              <input type="hidden" name="id" value={document.id} />
                              <button
                                type="submit"
                                className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted hover:bg-surface"
                              >
                                Excluir
                              </button>
                            </form>
                          ) : null}
                        </div>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/documentos" params={{}} />
          </>
        )}
      </Card>

      {expired > 0 ? (
        <p className="flex items-center gap-1.5 text-[11.5px] text-muted">
          <AlertTriangle size={13} aria-hidden /> Documentos vencidos continuam disponíveis para consulta até serem excluídos.
        </p>
      ) : null}
    </div>
  );
}
