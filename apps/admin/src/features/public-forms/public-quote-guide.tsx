import { GuidedTour } from "@/components/tour/guided-tour";
import type { Step } from "@/components/tour/screen-guide";
import type { MessageCatalog } from "@/i18n/core";

/** Resolve within this dialog or wizard, even when an unrelated plugin is behind it. */
export function quoteGuideSteps(button: HTMLElement): Step[] {
  const scope = button.closest(".public-link-manager--quote, .public-quote");
  if (!scope) return [];
  return Array.from(
    scope.querySelectorAll<HTMLElement>(
      "[data-savia-tour][data-savia-tour-title]",
    ),
  ).flatMap((target) => {
    const { saviaTourTitle: title, saviaTour: text } = target.dataset;
    return title && text ? [{ target, title, text }] : [];
  });
}

export function PublicQuoteGuide() {
  return (
    <span className="public-quote-guide">
      <GuidedTour resolve={quoteGuideSteps} />
    </span>
  );
}

export const visitorGuide = {
  vehicle: [
    "Ten a mano la placa y la información de tu vehículo. Si se completan datos automáticamente, revisa el año, la versión y el valor antes de avanzar.",
    "Have the registration and vehicle details ready. If any fields are filled in for you, check the year, model and value before continuing.",
    "Tenha a placa e os dados do veículo em mãos. Se os campos forem preenchidos automaticamente, confira o ano, a versão e o valor antes de avançar.",
  ],
  applicant: [
    "Usa los datos reales del solicitante y del conductor. Revisa el documento y la fecha de nacimiento. Nunca los envíes por el chat de un asistente.",
    "Use the applicant’s and driver’s actual details. Check the ID and date of birth. Never send them in an assistant chat.",
    "Informe os dados reais do solicitante e do condutor. Confira o documento e a data de nascimento. Nunca os envie pelo chat de um assistente.",
  ],
  contact: [
    "Revisa los datos de contacto y completa la verificación. Puedes volver al paso anterior para corregir información antes de enviar.",
    "Check your contact information and complete verification. You can return to the previous step to correct any details before submitting.",
    "Confira os dados de contato e conclua a verificação. Volte à etapa anterior para corrigir informações antes do envio.",
  ],
  choiceTitle: [
    "Elige cómo cotizar",
    "Choose how to get a quote",
    "Escolha como cotar",
  ],
  choice: [
    "Deja la casilla sin marcar para cotizar aquí. Si prefieres usar tu asistente, al final podrás autorizar una sola solicitud sin darle tus datos personales.",
    "Leave the box unchecked to request the quote here. With an assistant, you can authorize a single request at the end without sharing personal details.",
    "Deixe a caixa desmarcada para cotar aqui. Se preferir um assistente, autorize uma única solicitação ao final sem compartilhar dados pessoais.",
  ],
  next: [
    "Completa los campos obligatorios. Al avanzar se señalará cualquier dato que falte y conservarás lo que ya escribiste.",
    "Complete the required fields. If any are missing, you’ll see what to fix without losing your entries.",
    "Preencha os campos obrigatórios. A próxima etapa indicará o que falta sem apagar o que já escreveu.",
  ],
  finish: [
    "Envía la solicitud una sola vez. Espera la confirmación y conserva la referencia para consultar con la agencia.",
    "Submit your request once. Wait for confirmation and keep the reference for follow-up with the agency.",
    "Envie a solicitação uma vez. Aguarde a confirmação e guarde a referência para falar com a corretora.",
  ],
  authorize: [
    "Si estás de acuerdo, confirma y autoriza. Copia la instrucción únicamente a tu asistente de confianza. Mantén esta página abierta para ver el resultado o cancelar antes de que se use el código.",
    "If you agree, confirm and authorize. Share the copied instruction only with your trusted assistant. Keep this page open to check results or cancel before the code is used.",
    "Se concordar, confirme e autorize. Compartilhe a instrução apenas com seu assistente de confiança. Mantenha esta página aberta para consultar o resultado ou cancelar antes do uso do código.",
  ],
} as const satisfies MessageCatalog;
