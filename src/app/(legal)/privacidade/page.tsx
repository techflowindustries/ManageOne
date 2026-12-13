import type { Metadata } from "next";
import { LegalLayout, LegalSection } from "@/components/legal/legal-layout";
import { LEGAL } from "@/lib/config";

export const metadata: Metadata = { title: "Política de privacidade" };

export default function PrivacyPage() {
  return (
    <LegalLayout title="Política de privacidade" updatedAt="12 de dezembro de 2026">
      <p>
        Esta política explica quais dados o ManageOne trata, com quais finalidades, por quanto tempo e
        como o titular pode exercer seus direitos, em conformidade com a Lei Geral de Proteção de Dados
        (Lei nº 13.709/2018).
      </p>

      <LegalSection title="1. Papéis no tratamento">
        <p>
          Em relação aos dados cadastrais e de uso da plataforma, o ManageOne atua como controlador. Em
          relação aos dados de clientes e operações inseridos pela empresa contratante, o ManageOne atua
          como operador, seguindo as instruções do controlador (a empresa usuária).
        </p>
      </LegalSection>

      <LegalSection title="2. Dados tratados">
        <ul className="list-inside list-disc space-y-1.5">
          <li>Dados de conta: nome, e-mail, telefone e senha (armazenada apenas como hash).</li>
          <li>Dados da empresa: nome, tipo de negócio, telefone e configurações.</li>
          <li>Dados operacionais inseridos pelo cliente: clientes, agendamentos, orçamentos, produtos, movimentações e ordens.</li>
          <li>Registros técnicos: data e hora de acesso, endereço IP e identificação do navegador, para segurança e auditoria.</li>
          <li>Mensagens trocadas com a inteligência artificial, vinculadas à empresa e ao usuário.</li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Finalidades">
        <p>
          Os dados são usados para operar a plataforma, autenticar usuários, aplicar permissões, gerar
          indicadores e recomendações, registrar pagamentos, prestar suporte, cumprir obrigações legais e
          prevenir fraudes. Não vendemos dados pessoais.
        </p>
      </LegalSection>

      <LegalSection title="4. Compartilhamento">
        <p>
          O compartilhamento ocorre apenas com operadores necessários ao funcionamento do serviço, como
          provedor de hospedagem e banco de dados e provedor do modelo de inteligência artificial, sempre
          limitado ao necessário. Quando a inteligência artificial está habilitada, o servidor envia ao
          provedor apenas o contexto estruturado da pergunta — nunca senhas, tokens ou credenciais.
        </p>
        <p>[PREENCHER: liste os operadores contratados e os países de processamento antes da publicação.]</p>
      </LegalSection>

      <LegalSection title="5. Retenção">
        <p>
          Dados operacionais são mantidos enquanto a assinatura estiver ativa e, após o cancelamento, pelo
          prazo necessário ao cumprimento de obrigações legais e ao exercício regular de direitos. Dados
          de auditoria podem ser mantidos por prazo superior por exigência de segurança.
        </p>
      </LegalSection>

      <LegalSection title="6. Segurança">
        <p>
          Adotamos senhas com hash scrypt, sessões opacas com hash no banco, cookies httpOnly, controle de
          acesso por perfil, isolamento por empresa, validação de entradas, limites de tentativa e registro
          de auditoria. Nenhum sistema é imune a incidentes; caso ocorram, os titulares e a ANPD serão
          comunicados conforme a lei.
        </p>
      </LegalSection>

      <LegalSection title="7. Direitos do titular">
        <p>
          O titular pode solicitar acesso, correção, portabilidade, anonimização, bloqueio ou exclusão de
          dados, além de informações sobre compartilhamento. Use a página{" "}
          <a href="/dados" className="font-medium text-brand hover:text-brand-strong">
            Tratamento de dados
          </a>{" "}
          ou escreva para {LEGAL.dpoEmail || "[PREENCHER: e-mail do encarregado]"}.
        </p>
      </LegalSection>

      <LegalSection title="8. Cookies">
        <p>
          Utilizamos apenas cookies essenciais à autenticação e à segurança da sessão. Não usamos cookies
          de publicidade nesta versão.
        </p>
      </LegalSection>

      <LegalSection title="9. Contato">
        <p>
          Encarregado de proteção de dados: {LEGAL.dpoEmail || "[PREENCHER: nome e e-mail do DPO]"}.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
