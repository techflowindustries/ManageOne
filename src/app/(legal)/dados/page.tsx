import type { Metadata } from "next";
import Link from "next/link";
import { getSession } from "@/lib/auth/session";
import { LegalLayout, LegalSection } from "@/components/legal/legal-layout";
import { LEGAL } from "@/lib/config";
import { DataRequestForm } from "./data-request-form";

export const metadata: Metadata = { title: "Tratamento de dados" };

export default async function DataPage() {
  const session = await getSession().catch(() => null);

  return (
    <LegalLayout title="Tratamento de dados" updatedAt="15 de dezembro de 2026">
      <p>
        Use este canal para exercer seus direitos previstos na LGPD. Cada solicitação é registrada com um
        protocolo e analisada pela equipe responsável. Prazos legais são respeitados e, quando houver
        obrigação de guarda, a exclusão é substituída por bloqueio justificado.
      </p>

      <LegalSection title="Encarregado de dados (DPO)">
        <p>
          {LEGAL.dpoName} —{" "}
          <a href={`mailto:${LEGAL.dpoEmail}`} className="font-medium text-brand hover:text-brand-strong">
            {LEGAL.dpoEmail}
          </a>
        </p>
      </LegalSection>

      <LegalSection title="Antes de enviar">
        <p>
          Se você é cliente de uma empresa que usa o ManageOne, procure primeiro essa empresa: ela é a
          controladora dos dados operacionais. O ManageOne atua como operador nesses casos.
        </p>
        <p>
          Para acessar ou excluir sua própria conta de usuário, você também pode usar a página{" "}
          <Link href="/configuracoes" className="font-medium text-brand hover:text-brand-strong">
            Configurações
          </Link>{" "}
          quando estiver autenticado.
        </p>
      </LegalSection>

      <LegalSection title="Registrar solicitação">
        <div className="not-prose mt-2">
          <DataRequestForm defaultName={session?.user.name} defaultEmail={session?.user.email} />
        </div>
      </LegalSection>

      <LegalSection title="O que acontece depois">
        <ol className="list-inside list-decimal space-y-1.5">
          <li>A solicitação é registrada e ganha um protocolo.</li>
          <li>Confirmamos a identidade do solicitante quando necessário.</li>
          <li>Localizamos os dados e aplicamos a medida cabível.</li>
          <li>Respondemos no e-mail informado, dentro do prazo legal.</li>
        </ol>
      </LegalSection>
    </LegalLayout>
  );
}
