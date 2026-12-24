import type { MessageCatalog } from "@/i18n/core";

export const quotePublicationMessages = {
  launch: ["Cotizadores públicos", "Public quote forms", "Cotadores públicos"],
  launchHint: [
    "Usa la configuración guardada del cotizador para publicar un enlace o administrar los que ya compartiste.",
    "Publish a form with the saved quote settings or manage links you have shared.",
    "Publique um link com as configurações salvas do cotador ou gerencie os links que já compartilhou.",
  ],
  heading: ["Publicar cotizador", "Publish a quote form", "Publicar cotador"],
  intro: [
    "Crea un enlace para recibir solicitudes de cotización. Decide quién puede encontrarlo y cómo usarlo.",
    "Create a link to receive quote requests. Choose who can find it and how to use it.",
    "Crie um link para receber solicitações de cotação. Escolha quem pode encontrá-lo e como usá-lo.",
  ],
  shortOptional: [
    "Enlace corto opcional",
    "Optional short link",
    "Link curto opcional",
  ],
  title: ["Título público", "Public title", "Título público"],
  titleHint: [
    "Usa el nombre de la agencia y el producto. Es obligatorio para el directorio.",
    "Use the agency and product names. A title is required for directory listings.",
    "Use o nome da agência e do produto. O título é obrigatório para o diretório.",
  ],
  titleRequired: [
    "Escribe un título para aparecer en el directorio público.",
    "Enter a title to appear in the public directory.",
    "Digite um título para aparecer no diretório público.",
  ],
  titleWhitespace: [
    "Escribe un título con texto o deja el campo vacío.",
    "Enter a title with text or leave the field empty.",
    "Digite um título com texto ou deixe o campo vazio.",
  ],
  titleLength: [
    "El título debe tener 80 caracteres o menos. Acórtalo para continuar.",
    "The title must be 80 characters or fewer. Shorten it to continue.",
    "O título deve ter até 80 caracteres. Encurte-o para continuar.",
  ],
  titleCharacters: [
    "Quita los signos < y > y los caracteres de control o invisibles del título.",
    "Remove < and > and any control or invisible formatting characters from the title.",
    "Remova < e > e os caracteres de controle ou formatação invisível do título.",
  ],
  result: [
    "Mostrar el resultado público de la cotización al finalizar.",
    "Show the public quote result after submission.",
    "Mostrar o resultado público da cotação após o envio.",
  ],
  access: [
    "Acceso de agentes de IA",
    "AI agent access",
    "Acesso de agentes de IA",
  ],
  accessHint: [
    "Para habilitar agentes, primero activa el resultado público.",
    "Enable public results first to allow agents.",
    "Ative primeiro o resultado público para permitir agentes.",
  ],
  agent: [
    "Permitir que agentes de IA soliciten cotizaciones",
    "Allow AI agents to run this quote",
    "Permitir que agentes de IA executem esta cotação",
  ],
  agentHint: [
    "El cliente completa sus datos en Savia y autoriza una solicitud. El agente solo recibe precios y disponibilidad.",
    "The customer enters their details on Savia and authorizes one request. Agents receive only prices and availability.",
    "O cliente preenche os dados na Savia e autoriza uma solicitação. O agente recebe apenas preços e disponibilidade.",
  ],
  directory: [
    "Mostrar en el directorio público",
    "List in the public agent directory",
    "Listar no diretório público de agentes",
  ],
  directoryHint: [
    "Cualquier persona o agente podrá encontrar este cotizador. Si desactivas esta opción, solo se accede con el enlace.",
    "Anyone can find this quote form, including agents. Leave this off for link-only access.",
    "Qualquer pessoa ou agente poderá encontrar o cotador. Desative esta opção para permitir acesso apenas pelo link.",
  ],
  customer: ["Enlace para clientes", "Customer link", "Link para clientes"],
  customerHint: [
    "Cualquier persona con el enlace puede abrir el formulario.",
    "Anyone with the link can open the form.",
    "Qualquer pessoa com o link pode abrir o formulário.",
  ],
  assisted: [
    "Acceso por enlace para IA",
    "Link-assisted AI access",
    "Acesso de IA por link",
  ],
  disabled: [
    "Acceso de IA desactivado",
    "AI access off",
    "Acesso de IA desativado",
  ],
  listed: [
    "En el directorio público",
    "Listed in public directory",
    "No diretório público",
  ],
  unlisted: [
    "Fuera del directorio público",
    "Not listed in public directory",
    "Fora do diretório público",
  ],
  agentLink: ["Enlace para agente", "Agent link", "Link para agente"],
  descriptor: [
    "Descripción JSON para agentes",
    "Agent JSON description",
    "Descrição JSON para agentes",
  ],
  mcp: ["Servidor MCP", "MCP server", "Servidor MCP"],
  directoryLink: [
    "Directorio público",
    "Public directory",
    "Diretório público",
  ],
  copy: ["Copiar", "Copy", "Copiar"],
  copied: ["Enlace copiado.", "Link copied.", "Link copiado."],
  copyError: [
    "No se pudo copiar. Selecciona el enlace y cópialo manualmente.",
    "Could not copy. Select the link and copy it manually.",
    "Não foi possível copiar. Selecione o link e copie manualmente.",
  ],
  open: ["Abrir", "Open", "Abrir"],
  guideTitle: [
    "Nombre, resultados y acceso de IA",
    "Title, results and AI access",
    "Nome, resultados e acesso de IA",
  ],
  guide: [
    "Escribe un nombre reconocible. Activa el resultado para mostrar precios. Puedes permitir el uso de asistentes y elegir si cualquiera puede encontrar el cotizador en el directorio.",
    "Choose a recognizable title. Enable results to show prices. You can allow assistants and choose whether anyone can find the form in the directory.",
    "Escolha um nome reconhecível. Ative o resultado para mostrar preços. Você pode permitir assistentes e escolher se todos poderão encontrar o cotador no diretório.",
  ],
  confirmGuideTitle: [
    "Revisa antes de publicar",
    "Review before publishing",
    "Revise antes de publicar",
  ],
  confirmGuide: [
    "Confirma la versión y pulsa Publicar enlace cuando estés listo. Si cambias los productos, publica un enlace nuevo. Esta guía no publica nada.",
    "Confirm this version and select Publish link when ready. If products change, publish a new link. This tour never publishes anything.",
    "Confirme a versão e escolha Publicar link quando estiver pronto. Se os produtos mudarem, publique um novo link. O guia não publica nada.",
  ],
  createGuideTitle: [
    "Vigencia y límite",
    "Expiration and limit",
    "Validade e limite",
  ],
  createGuide: [
    "Define cuándo vence el enlace y cuántas solicitudes puede recibir al día.",
    "Set when the link expires and how many requests it can receive each day.",
    "Defina quando o link expira e quantas solicitações pode receber por dia.",
  ],
  shareGuideTitle: ["Compartir enlaces", "Share links", "Compartilhar links"],
  shareGuide: [
    "Copia el enlace para clientes o, si habilitaste agentes, comparte sus enlaces. Puedes revocar el acceso aquí.",
    "Copy the customer link or, if agents are enabled, share their links. You can revoke access here.",
    "Copie o link do cliente ou, se ativou agentes, compartilhe os links deles. Você pode revogar o acesso aqui.",
  ],
} as const satisfies MessageCatalog;
