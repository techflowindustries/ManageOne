import type { Metadata } from "next";
import { LegalLayout, LegalSection } from "@/components/legal/legal-layout";
import { LEGAL, LEGAL_CONTACT_EMAIL, LEGAL_DPO_NAME, PLAN_PRICE_LABEL } from "@/lib/config";

export const metadata: Metadata = { title: "Termos de uso" };

export default function TermsPage() {
  return (
    <LegalLayout title="Termos de uso" updatedAt="15 de dezembro de 2026">
      <p>
        Estes Termos regulam o uso da plataforma ManageOne (nome comercial &ldquo;Manage One&rdquo;),
        um sistema de gestão para pequenos negócios que reúne clientes, agendamentos, orçamentos,
        estoque e ordens de serviço, com recursos de inteligência artificial.
      </p>

      <LegalSection title="1. Quem fornece o serviço">
        <p>
          O ManageOne é operado por {LEGAL_DPO_NAME}, responsável legal pela plataforma.
        </p>
        <p>
          {LEGAL.companyName
            ? <>Razão social: {LEGAL.companyName}. </>
            : <>Razão social: [PREENCHER: razão social, se pessoa jurídica]. </>}
          {LEGAL.cnpj
            ? <>CNPJ/CPF: {LEGAL.cnpj}. </>
            : <>CNPJ/CPF: [PREENCHER: CNPJ ou CPF]. </>}
          {LEGAL.address
            ? <>Endereço: {LEGAL.address}.</>
            : <>Endereço: [PREENCHER: endereço].</>}
        </p>
        <p>
          Contato:{" "}
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="font-medium text-brand hover:text-brand-strong">
            {LEGAL_CONTACT_EMAIL}
          </a>
          .
        </p>
      </LegalSection>

      <LegalSection title="2. Cadastro e conta">
        <p>
          Para usar a plataforma é necessário criar uma conta com informações verdadeiras e manter a
          senha em sigilo. O titular da conta é responsável pelas ações realizadas pelos usuários que
          convidar para a sua empresa.
        </p>
        <p>
          Cada empresa é isolada das demais. Um usuário só acessa os dados das empresas às quais está
          vinculado, conforme o perfil atribuído (proprietário, administrador ou funcionário).
        </p>
      </LegalSection>

      <LegalSection title="3. Plano e pagamento">
        <p>
          A plataforma é oferecida em um único plano, ManageOne Completo, por {PLAN_PRICE_LABEL} por mês,
          com os cinco módulos e a inteligência artificial incluída, respeitados os limites de uso
          configurados.
        </p>
        <p>
          O pagamento é feito por Pix ou cartão de crédito recorrente, processados pelo Mercado Pago.
          A assinatura é ativada automaticamente após a confirmação do pagamento pelo provedor. O
          cadastro, por si só, não ativa o acesso pago.
        </p>
      </LegalSection>

      <LegalSection title="4. Uso adequado">
        <p>O usuário se compromete a não:</p>
        <ul className="list-inside list-disc space-y-1.5">
          <li>tentar acessar dados de outras empresas ou contas;</li>
          <li>inserir conteúdo ilícito, ofensivo ou que viole direitos de terceiros;</li>
          <li>realizar engenharia reversa, automação abusiva ou sobrecarga da infraestrutura;</li>
          <li>compartilhar credenciais de acesso.</li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Inteligência artificial">
        <p>
          A ManageOne IA responde com base nos dados registrados pela própria empresa, consultados por
          uma camada de servidor que aplica permissões. As respostas podem conter imprecisões e não
          substituem decisões profissionais, contábeis, jurídicas ou financeiras.
        </p>
        <p>
          Nenhuma ação que altere dados é executada pela IA sem autorização explícita do usuário. O uso
          está sujeito a limites mensais para controle de custos.
        </p>
      </LegalSection>

      <LegalSection title="6. Disponibilidade e suporte">
        <p>
          Buscamos manter a plataforma disponível de forma contínua, mas podem ocorrer interrupções
          programadas ou por falhas técnicas. O suporte é prestado pelos canais informados na página de
          suporte e pelo e-mail{" "}
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="font-medium text-brand hover:text-brand-strong">
            {LEGAL_CONTACT_EMAIL}
          </a>
          .
        </p>
      </LegalSection>

      <LegalSection title="7. Suspensão e encerramento">
        <p>
          A assinatura pode ser suspensa por falta de pagamento, sem exclusão imediata dos dados. O
          cancelamento pode ser solicitado a qualquer momento, conforme a Política de cancelamento.
        </p>
      </LegalSection>

      <LegalSection title="8. Limitação de responsabilidade">
        <p>
          O ManageOne é uma ferramenta de organização. O usuário é responsável pelas informações que
          registra e pelas decisões que toma a partir delas. Não respondemos por lucros cessantes
          decorrentes de uso indevido ou de dados incorretos inseridos pelo cliente.
        </p>
      </LegalSection>

      <LegalSection title="9. Alterações">
        <p>
          Estes Termos podem ser atualizados. Mudanças relevantes serão comunicadas na plataforma com
          antecedência razoável.
        </p>
      </LegalSection>

      <LegalSection title="10. Legislação e foro">
        <p>
          Aplica-se a legislação brasileira. O foro de eleição será o da comarca do domicílio do
          fornecedor, salvo disposição legal em contrário aplicável ao consumidor.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
