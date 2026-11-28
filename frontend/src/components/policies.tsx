import Link from "next/link";
import { PublicHeader } from "./ui";

export function PolicyPage({ privacy = false }: { privacy?: boolean }) {
  return (
    <>
      <PublicHeader />
      <main className="public-content" style={{ maxWidth: 860 }}>
        <p className="eyebrow">AGENDAFÁCIL · AMBIENTE DE DESENVOLVIMENTO</p>
        <h1 className="section-title">
          {privacy
            ? "Como seus dados são utilizados"
            : "Condições de uso do ambiente local"}
        </h1>
        <p className="notice">
          Este ambiente está em desenvolvimento. Os documentos definitivos, a
          identificação do responsável pela plataforma e o canal de privacidade
          devem ser aprovados antes da abertura ao público.
        </p>
        {privacy ? (
          <>
            <h2>Conta e atendimento</h2>
            <p className="prose">
              Nome, e-mail e telefone são utilizados para manter sua conta,
              permitir o contato necessário ao atendimento e enviar comunicações
              sobre os seus serviços. Solicitações, propostas, contratos e
              mensagens ficam vinculados aos participantes autorizados.
            </p>
            <h2>Perfil público e documentos</h2>
            <p className="prose">
              O perfil profissional pode exibir apresentação, cidade, serviços,
              portfólio e avaliações. O telefone só é exibido quando autorizado
              pelo profissional. Documentos de verificação são privados e
              acessíveis ao titular e aos administradores responsáveis pela
              análise.
            </p>
            <h2>Cookies necessários e segurança</h2>
            <p className="prose">
              A plataforma utiliza cookies de sessão e proteção contra
              requisições indevidas. Registros de acesso, sessões e auditoria
              apoiam a segurança e a investigação de problemas. A senha é
              armazenada por meio de hash, sem ser exibida nos perfis.
            </p>
            <h2>Acesso aos seus dados</h2>
            <p className="prose">
              Na área Minha conta, você pode atualizar seus dados, encerrar
              sessões e exportar uma cópia dos registros vinculados à sua conta.
              A retenção e os procedimentos de exclusão do ambiente de produção
              serão descritos na política definitiva.
            </p>
          </>
        ) : (
          <>
            <h2>Uma conta, diferentes possibilidades</h2>
            <p className="prose">
              Você pode contratar serviços e criar um perfil para oferecer seu
              trabalho como autônomo ou empresa. As informações fornecidas devem
              ser verdadeiras e você deve proteger suas credenciais de acesso.
            </p>
            <h2>Solicitações e propostas</h2>
            <p className="prose">
              A solicitação descreve o serviço desejado e é compartilhada com
              profissionais compatíveis. Publicar uma solicitação não equivale a
              contratar um serviço. A contratação ocorre quando o cliente aceita
              uma proposta, com valor, prazo e condições apresentados pelo
              profissional.
            </p>
            <h2>Atendimento e comunicação</h2>
            <p className="prose">
              Os participantes combinam o atendimento, o pagamento e os detalhes
              do trabalho. O AgendaFácil organiza a comunicação e o
              acompanhamento, sem processar pagamentos neste ambiente.
              Recebimentos financeiros são declarações do prestador.
            </p>
            <h2>Uso responsável</h2>
            <p className="prose">
              Não publique conteúdo enganoso, abusivo ou dados de terceiros sem
              autorização. Avaliações devem refletir serviços efetivamente
              concluídos. Relatos de problemas podem ser enviados à
              administração pelo fluxo disponível nas contratações.
            </p>
          </>
        )}
        <p>
          <Link
            className="text-link"
            href={privacy ? "/termos" : "/privacidade"}
          >
            {privacy ? "Condições de uso" : "Como seus dados são utilizados"}
          </Link>
        </p>
      </main>
    </>
  );
}
