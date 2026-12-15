import type { Metadata } from "next";
import Link from "next/link";
import { Mail, ShieldCheck } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "E-mail da plataforma" };

export default async function AdminEmailPage() {
  await requirePlatformAdmin();
  const mailbox = await db.gmailMailbox.findFirst({
    select: { email: true, scopes: true, connectedAt: true, updatedAt: true },
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">E-mail da plataforma</h1>
        <p className="mt-1 text-sm text-muted">Conexão central do Manage One. Não fica disponível para empresas clientes.</p>
      </div>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Mail size={16} /> Caixa Gmail</CardTitle></CardHeader>
        <CardBody className="space-y-3">
          {mailbox ? (
            <>
              <p className="text-sm text-ink">Conectada: <strong>{mailbox.email}</strong></p>
              <p className="text-xs text-muted">Permissão atual: leitura de mensagens (gmail.readonly).</p>
              <p className="text-xs text-muted">Conectada em: {mailbox.connectedAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
              <Link href="/api/admin/gmail/connect" className="inline-flex rounded-md bg-brand px-3 py-2 text-sm font-medium text-white">Reconectar Gmail</Link>
            </>
          ) : (
            <>
              <p className="text-sm text-muted">Nenhuma caixa Gmail foi conectada.</p>
              <Link href="/api/admin/gmail/connect" className="inline-flex rounded-md bg-brand px-3 py-2 text-sm font-medium text-white">Conectar Gmail da plataforma</Link>
            </>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardBody className="flex items-start gap-2">
          <ShieldCheck size={16} className="mt-0.5 text-muted" />
          <p className="text-xs leading-relaxed text-muted">Nesta primeira etapa, a integração solicita apenas leitura. O sistema ainda não envia e-mails nem executa respostas automáticas.</p>
        </CardBody>
      </Card>
    </div>
  );
}
