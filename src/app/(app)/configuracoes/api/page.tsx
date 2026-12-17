import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, KeyRound, ShieldCheck } from "lucide-react";
import { requireManager } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { apiScopeLabel } from "@/lib/labels";
import { CURRENT_PLAN, resolvePlan } from "@/lib/plans";
import { CreateApiKeyForm, RevokeApiKeyForm } from "./api-key-forms";

export const metadata: Metadata = { title: "API pública" };

export default async function ApiKeysPage() {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const [keys, activeKeyCount, subscription] = await Promise.all([
    db.apiKey.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        active: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
        creatorMembership: { select: { user: { select: { name: true } } } },
      },
    }),
    db.apiKey.count({ where: { companyId, active: true, revokedAt: null } }),
    db.subscription.findUnique({ where: { companyId }, select: { plan: true } }),
  ]);
  const resolvedPlan = resolvePlan(subscription?.plan ?? CURRENT_PLAN.code);

  return (
    <div className="space-y-4">
      <PageHeader
        title="API pública"
        description="Chaves de acesso somente leitura para integrar sistemas externos com os dados da empresa."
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
            <KeyRound size={15} className="text-muted" aria-hidden /> Nova chave
          </CardTitle>
          <span className="text-[11.5px] text-muted">
            {resolvedPlan
              ? `${activeKeyCount} de ${resolvedPlan.maxActiveApiKeys} chaves ativas`
              : `${activeKeyCount} chave(s) ativa(s)`}
          </span>
        </CardHeader>
        <CardBody>
          {resolvedPlan ? (
            <CreateApiKeyForm />
          ) : (
            <Alert tone="warning" title="Código de plano não reconhecido">
              O plano registrado para a empresa não está no catálogo atual. A criação de novas chaves
              fica bloqueada até a regularização do plano; fale com o suporte.
            </Alert>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-muted" aria-hidden /> Chaves da empresa
          </CardTitle>
          <span className="text-[11.5px] text-muted">{keys.length} chave(s)</span>
        </CardHeader>
        {keys.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="Nenhuma chave de API criada"
            description="Gere uma chave com os escopos necessários para liberar integrações somente leitura."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table className="min-w-[820px]">
              <THead>
                <TR>
                  <TH>Chave</TH>
                  <TH>Escopos</TH>
                  <TH>Status</TH>
                  <TH>Último uso</TH>
                  <TH>Criada em</TH>
                  <TH>Ações</TH>
                </TR>
              </THead>
              <TBody>
                {keys.map((key) => {
                  const revoked = Boolean(key.revokedAt) || !key.active;
                  return (
                    <TR key={key.id}>
                      <TD>
                        <p className="font-medium text-ink">{key.name}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-muted">{key.keyPrefix}…</p>
                      </TD>
                      <TD>
                        <div className="flex flex-wrap gap-1">
                          {key.scopes.map((scope) => (
                            <Badge key={scope} tone="neutral">
                              {apiScopeLabel[scope]}
                            </Badge>
                          ))}
                        </div>
                      </TD>
                      <TD>
                        <Badge tone={revoked ? "danger" : "success"}>
                          {revoked ? "Revogada" : "Ativa"}
                        </Badge>
                      </TD>
                      <TD className="text-[11.5px] text-muted">
                        {key.lastUsedAt ? formatDateTime(key.lastUsedAt) : "Ainda não utilizada"}
                      </TD>
                      <TD className="text-[11.5px] text-muted">
                        {formatDateTime(key.createdAt)}
                        <p className="mt-0.5">por {key.creatorMembership.user.name}</p>
                      </TD>
                      <TD>
                        {!revoked ? (
                          <RevokeApiKeyForm keyId={key.id} keyName={key.name} />
                        ) : key.revokedAt ? (
                          <span className="text-[11.5px] text-muted">
                            Revogada em {formatDateTime(key.revokedAt)}
                          </span>
                        ) : (
                          <span className="text-[11.5px] text-muted">Inativa</span>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-muted" aria-hidden /> Como usar
          </CardTitle>
        </CardHeader>
        <CardBody className="space-y-2 text-[12px] leading-relaxed text-muted">
          <p>
            Envie o token no cabeçalho <code className="font-mono text-[11px] text-ink">Authorization: Bearer &lt;token&gt;</code>{" "}
            para <code className="font-mono text-[11px] text-ink">GET /api/public/v1/&lt;recurso&gt;?limit=50</code>.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Recursos: <span className="font-mono text-[11px] text-ink">customers</span>,{" "}
              <span className="font-mono text-[11px] text-ink">appointments</span>,{" "}
              <span className="font-mono text-[11px] text-ink">quotes</span>,{" "}
              <span className="font-mono text-[11px] text-ink">orders</span>,{" "}
              <span className="font-mono text-[11px] text-ink">products</span> e{" "}
              <span className="font-mono text-[11px] text-ink">summary</span>.
            </li>
            <li>Somente leitura, com limite de 100 registros por requisição e 120 requisições por minuto por chave.</li>
            <li>Chaves revogadas ou sem o escopo necessário são recusadas; cada chave acessa apenas a própria empresa.</li>
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
