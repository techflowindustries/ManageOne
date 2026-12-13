import type { Metadata } from "next";
import { LegalLayout, LegalSection } from "@/components/legal/legal-layout";
import { PLAN_PRICE_LABEL } from "@/lib/config";

export const metadata: Metadata = { title: "Política de cancelamento" };

export default function CancellationPage() {
  return (
    <LegalLayout title="Política de cancelamento" updatedAt="12 de dezembro de 2026">
      <LegalSection title="1. Como cancelar">
        <p>
          O cancelamento pode ser solicitado pelo proprietário da conta na área de Assinatura, pelo
          suporte ou pelo e-mail informado na página de contato. Não há fidelidade mínima.
        </p>
      </LegalSection>

      <LegalSection title="2. Efeitos do cancelamento">
        <p>
          O acesso permanece disponível até o fim do período já pago. Depois disso, os módulos
          operacionais ficam bloqueados, mas os dados não são apagados imediatamente: permanecem
          preservados pelo prazo legal e podem ser exportados pelo titular.
        </p>
      </LegalSection>

      <LegalSection title="3. Reativação">
        <p>
          A reativação pode ser feita a qualquer momento pelo pagamento de novo período via Pix. Após a
          confirmação do recebimento, o acesso é restabelecido com o histórico preservado.
        </p>
      </LegalSection>

      <LegalSection title="4. Pagamentos já realizados">
        <p>
          O plano custa {PLAN_PRICE_LABEL} por mês e é cobrado por período. Não há reembolso proporcional
          de período já iniciado, salvo previsão legal obrigatória. O cancelamento interrompe as próximas
          renovações.
        </p>
      </LegalSection>

      <LegalSection title="5. Exclusão definitiva">
        <p>
          Após o cancelamento e o prazo legal de guarda, o titular pode solicitar a exclusão definitiva
          dos dados pelo canal de{" "}
          <a href="/dados" className="font-medium text-brand hover:text-brand-strong">
            tratamento de dados
          </a>
          . A exclusão observará obrigações fiscais, contábeis e de defesa em processos.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
