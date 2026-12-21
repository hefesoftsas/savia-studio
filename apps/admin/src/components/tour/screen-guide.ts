import type { AppLocale } from "@/i18n/app-locale";
import { pluginSteps } from "./plugin-guide";

export type Step = {
  target: HTMLElement;
  source?: string;
  title: string;
  text: string;
  locate?: () => Promise<DOMRect | null>;
};
const help: Record<string, [string, string, string]> = {
  "save-link": [
    "Comprueba el enlace y elige dónde guardarlo para recuperarlo desde Páginas.",
    "Check the link and choose where to save it in Pages.",
    "Confira o link e escolha onde salvá-lo em Páginas.",
  ],
  "sample-request-quotes": [
    "Revisa la solicitud y los artículos antes de preparar la cotización.",
    "Review the request and items before preparing a quote.",
    "Confira a solicitação e os itens antes de preparar a cotação.",
  ],
  users: [
    "Busca una persona y abre su ficha para revisar su cuenta. Usa Roles y permisos para cambiar sus accesos.",
    "Find a person and open their account. Change access in Roles and permissions.",
    "Busque uma pessoa e abra sua conta. Altere acessos em Perfis e permissões.",
  ],
  tenants: [
    "Elige el espacio que quieres administrar. Comprueba su nombre antes de editar la configuración.",
    "Choose a workspace and check its name before editing settings.",
    "Escolha o espaço e confira o nome antes de alterar as configurações.",
  ],
  plugins: [
    "Abre una fila para consultar versiones y conexiones. El botón de encendido cambia la disponibilidad del plugin en este espacio.",
    "Open a row for versions and connections. The power button changes availability in this workspace.",
    "Abra uma linha para ver versões e conexões. O botão de energia altera a disponibilidade no espaço.",
  ],
  "plugin-studio": [
    "Crea un proyecto o abre una versión existente. Revisa los cambios en la vista previa antes de publicar.",
    "Start a project or open a version. Preview changes before publishing.",
    "Crie um projeto ou abra uma versão. Confira a prévia antes de publicar.",
  ],
  "savia-request": [
    "Elige un flujo y revisa sus pasos, variables y destino. Una ejecución real puede enviar datos al proveedor.",
    "Choose a flow and check steps, variables and destination. A live run can send data to the provider.",
    "Escolha um fluxo e confira etapas, variáveis e destino. Uma execução real pode enviar dados ao provedor.",
  ],
  "savia-flows": [
    "Elige un flujo, revisa qué lo inicia y sigue las acciones en orden antes de activarlo.",
    "Choose a flow, check its trigger and follow the actions before enabling it.",
    "Escolha um fluxo e confira o gatilho e as ações antes de ativá-lo.",
  ],
  connections: [
    "Abre una conexión para comprobar el proveedor y qué cuenta está vinculada antes de usarla.",
    "Open a connection to check the provider and linked account before use.",
    "Abra uma conexão para conferir o provedor e a conta vinculada.",
  ],
  "virtual-employees": [
    "Elige un empleado para revisar sus instrucciones, herramientas y acceso a los datos.",
    "Choose an employee to review instructions, tools and data access.",
    "Escolha um funcionário para revisar instruções, ferramentas e acesso aos dados.",
  ],
  "service-credentials": [
    "Elige el servicio que quieres configurar. Guarda sus claves solo en los campos destinados a credenciales.",
    "Choose a service. Only store keys in credential fields.",
    "Selecione o serviço. Salve as chaves apenas nos campos de credenciais.",
  ],
  "assistant-configuration": [
    "Revisa las instrucciones y herramientas que el asistente puede usar en este espacio.",
    "Check the instructions and tools available to the assistant in this workspace.",
    "Revise as instruções e ferramentas do assistente neste espaço.",
  ],
  "tenant-branding": [
    "Personaliza el nombre y la identidad visual del espacio. Revisa la vista previa antes de guardar.",
    "Customize the workspace name and branding. Preview before saving.",
    "Personalize o nome e a identidade visual do espaço. Confira a prévia antes de salvar.",
  ],
  account: [
    "Revisa tus datos personales y preferencias. Los cambios aquí corresponden a tu cuenta.",
    "Review personal information and preferences for your account.",
    "Confira seus dados e preferências pessoais da conta.",
  ],
  notifications: [
    "Abre un aviso para consultar su origen y volver a la actividad correspondiente.",
    "Open a notification to check its source and return to the related activity.",
    "Abra um aviso para consultar a origem e voltar à atividade.",
  ],
  automations: [
    "Crea una regla para programar una tarea o abre Flujos de trabajo para combinar varios pasos.",
    "Create a rule to schedule a task or open Workflows for multiple steps.",
    "Crie uma regra para agendar uma tarefa ou abra Fluxos de trabalho para combinar etapas.",
  ],
  "day-tasks": [
    "Filtra las tareas de Savia y de los plugins por estado. Abre el proyecto para gestionar sus tareas.",
    "Filter Savia and plugin tasks by status. Open a project to manage its tasks.",
    "Filtre tarefas do Savia e dos plugins por estado. Abra o projeto para gerenciar suas tarefas.",
  ],
  dashboards: [
    "Abre Reportes para consultar resultados o usa Tableros para organizar tus indicadores.",
    "Open Reports to see results or use Dashboards to organize metrics.",
    "Abra Relatórios para ver resultados ou use Painéis para organizar indicadores.",
  ],
  operations: [
    "Seguimiento está en Mi día y Reportes en Tableros. Para importar un CSV, abre la pantalla de destino.",
    "Find tasks in My day and reports in Dashboards. Open the target screen to import CSV.",
    "Veja tarefas em Meu dia e relatórios em Painéis. Abra a tela de destino para importar CSV.",
  ],
  admin: [
    "Organiza las pantallas del menú o ajusta su configuración. Para instalar extensiones abre Plugins.",
    "Organize menu screens or edit their settings. Open Plugins to install extensions.",
    "Organize telas do menu ou altere as configurações. Abra Plugins para instalar extensões.",
  ],
  "collection-sources": [
    "Elige una fuente para revisar la conexión y las colecciones que suministran datos a tus pantallas.",
    "Select a source to review the connection and collections powering your screens.",
    "Selecione uma fonte para verificar a conexão e as coleções usadas nas telas.",
  ],
  audit: [
    "Acota el historial por fecha o actividad y abre un evento para revisar los cambios.",
    "Filter history by date or activity and open an event to inspect changes.",
    "Filtre o histórico por data ou atividade e abra um evento para verificar as alterações.",
  ],
  studio: [
    "Busca un registro y ábrelo para consultar sus datos. Las acciones disponibles dependen de tus permisos.",
    "Find a record and open it for details. Available actions depend on your permissions.",
    "Busque um registro e abra seus detalhes. As ações dependem de suas permissões.",
  ],
  "my-day": [
    "Consulta tus pendientes y abre una tarea para ver el detalle o actualizar su estado.",
    "Check pending work and open a task to review or update it.",
    "Consulte pendências e abra uma tarefa para ver ou atualizar o estado.",
  ],
  pages: [
    "Elige una página del menú para leerla o editarla. Puedes organizar el contenido en subpáginas.",
    "Choose a page to read or edit. Organize content in subpages.",
    "Escolha uma página para ler ou editar. Organize conteúdo em subpáginas.",
  ],
  bookings: [
    "Revisa la fecha y la disponibilidad antes de crear o cambiar una cita.",
    "Check the date and availability before scheduling or changing an appointment.",
    "Confira a data e a disponibilidade antes de marcar ou alterar um compromisso.",
  ],
  "office-suite": [
    "Abre un documento existente o crea uno nuevo. Comprueba el nombre de la copia antes de editar.",
    "Open a document or create one. Check the copy name before editing.",
    "Abra um documento ou crie um novo. Confira o nome da cópia antes de editar.",
  ],
  "companion-recordings": [
    "Selecciona una grabación para reproducirla o consultar su transcripción si está disponible.",
    "Choose a recording to play it or read its transcript when available.",
    "Escolha uma gravação para reproduzir ou consultar a transcrição disponível.",
  ],
  procurement_projects: [
    "Elige un proyecto para consultar sus documentos y preparar la oferta. Revisa si el copiloto espera una respuesta.",
    "Choose a project to review documents and prepare a bid. Check if the copilot needs an answer.",
    "Escolha um projeto para revisar documentos e preparar a proposta. Veja se o copiloto aguarda uma resposta.",
  ],
  procurement_opportunities: [
    "Busca por entidad o palabra clave. Revisa el cierre de la convocatoria antes de importarla a tus proyectos.",
    "Search by agency or keyword. Check the deadline before importing into projects.",
    "Busque por entidade ou palavra-chave. Confira o prazo antes de importar para os projetos.",
  ],
};
export function visible(el: HTMLElement) {
  return (
    !!el.getClientRects().length &&
    !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    getComputedStyle(el).visibility !== "hidden"
  );
}
export async function screenSteps(
  root: HTMLElement,
  pathname: string,
  search: string,
  locale: AppLocale,
) {
  const i = locale === "es" ? 0 : locale === "pt" ? 2 : 1;
  const pick = (es: string, en: string, pt: string) => [es, en, pt][i];
  const query = new URLSearchParams(search);
  const route = pathname.split("/")[1];
  const view = query.get("view") || "records";
  const section =
    route === "studio" ||
    route === "crm" ||
    (route === "my-day" && view === "day-tasks")
      ? view === "records"
        ? query.get("object") || "studio"
        : view
      : route;
  const key =
    route === "my-integrations"
      ? query.get("tab") || "connections"
      : route === "provider-credentials" || route === "crm-connections"
        ? "connections"
        : section;
  const description = Object.hasOwn(help, key)
    ? help[key]
    : route === "studio" || route === "crm"
      ? help.studio
      : undefined;
  const steps: Step[] = [];
  const first = (selector: string) =>
    Array.from(root.querySelectorAll<HTMLElement>(selector)).find(visible);
  const add = (
    target: HTMLElement | undefined,
    title: string,
    text: string,
  ) => {
    if (target && visible(target) && !steps.some((s) => s.target === target))
      steps.push({ target, title, text });
  };
  const frame = first("iframe[data-savia-plugin]") as
    HTMLIFrameElement | undefined;
  if (frame) {
    const defined = await pluginSteps(frame, locale, description?.[i]);
    if (defined.length) return defined;
  }
  const heading = first("h1,h2,[role=heading]");
  const title =
    heading?.innerText?.trim().slice(0, 75) ||
    frame?.title ||
    pick("Esta pantalla", "This screen", "Esta tela");
  add(
    heading ??
      frame ??
      first("h3,legend,[role=tablist],button,header,section,main"),
    title,
    description?.[i] ??
      pick(
        "Revisa la sección activa y el espacio de trabajo antes de hacer cambios.",
        "Check the current section and workspace before making changes.",
        "Confira a seção e o espaço atuais antes de fazer alterações.",
      ),
  );
  add(
    first("[role=tablist],nav.op-tabs"),
    pick("Cambia de sección", "Switch sections", "Mude de seção"),
    pick(
      "La pestaña resaltada indica qué estás viendo. Elige otra para ver sus opciones.",
      "The highlighted tab is active. Select another to see its options.",
      "A aba destacada está ativa. Selecione outra para ver as opções.",
    ),
  );
  add(
    first(
      'input[type=search],input[placeholder*="buscar" i],input[placeholder*="search" i],input[placeholder*="pesquisar" i]',
    ),
    pick("Encuentra un resultado", "Find a result", "Encontre um resultado"),
    pick(
      "Escribe parte del nombre o una palabra clave. Borra el texto para volver a ver todos los resultados.",
      "Enter part of a name or keyword. Clear it to restore all results.",
      "Digite parte do nome ou palavra-chave. Limpe para ver todos os resultados.",
    ),
  );
  add(
    first('button[aria-label*="filtr" i],button[aria-label*="filter" i]'),
    pick("Filtra la lista", "Filter the list", "Filtre a lista"),
    pick(
      "Combina los filtros para acotar la búsqueda. Si faltan resultados, revisa los filtros activos.",
      "Combine filters to narrow results. Check active filters if something is missing.",
      "Combine filtros para restringir resultados. Confira os filtros ativos se faltar algo.",
    ),
  );
  add(
    first("form label, [role=combobox],select"),
    pick("Revisa los campos", "Check the fields", "Confira os campos"),
    pick(
      "Comprueba los valores seleccionados y completa los campos obligatorios antes de continuar.",
      "Review selected values and fill required fields before continuing.",
      "Confira os valores e preencha os campos obrigatórios antes de continuar.",
    ),
  );
  add(
    first("thead,[role=rowgroup],details>summary"),
    pick("Revisa el contenido", "Review details", "Confira o conteúdo"),
    pick(
      "Consulta los detalles de cada elemento antes de actuar sobre él.",
      "Review each item's details before taking action.",
      "Confira os detalhes de cada item antes de agir.",
    ),
  );
  const labelOf = (el: HTMLElement) =>
    (
      el.innerText?.trim() ||
      el.getAttribute("aria-label") ||
      el.title ||
      ""
    ).trim();
  const create = Array.from(
    root.querySelectorAll<HTMLButtonElement>("button:not(:disabled),a[href]"),
  ).find(
    (el) =>
      visible(el) &&
      /^(crear|nuevo|nueva|añadir|agregar|subir|create|new|add|upload|criar|novo|nova|adicionar)\b/i.test(
        labelOf(el),
      ),
  );
  if (create)
    add(
      create,
      labelOf(create).slice(0, 70),
      pick(
        "Cuando termines la guía, usa esta opción para empezar. Revisa el espacio y los datos antes de confirmar.",
        "Use this option after the tour. Review the workspace and details before confirming.",
        "Use esta opção após o guia. Confira o espaço e os dados antes de confirmar.",
      ),
    );
  add(
    first("form button[type=submit]"),
    pick("Confirma los cambios", "Confirm changes", "Confirme as alterações"),
    pick(
      "Revisa el formulario antes de enviarlo. Esta guía no pulsa botones ni guarda datos.",
      "Review the form before submitting. This tour never activates controls or saves data.",
      "Revise antes de enviar. O guia não aciona controles nem salva dados.",
    ),
  );
  const shell = root.closest("main");
  if (steps.length < 2)
    add(
      shell?.querySelector<HTMLElement>("#breadcrumb:not(:empty)") ?? undefined,
      pick("Ubica la pantalla", "Locate this screen", "Localize a tela"),
      pick(
        "Aquí puedes comprobar en qué sección estás antes de volver al menú.",
        "Check which section you are in before returning to the menu.",
        "Confira em qual seção está antes de voltar ao menu.",
      ),
    );

  if (steps.length < 3)
    add(
      shell?.querySelector<HTMLElement>("[data-sidebar=trigger]") ?? undefined,
      pick("Explora el menú", "Explore the menu", "Explore o menu"),
      pick(
        "Abre o contrae el menú lateral para cambiar de pantalla o ganar espacio.",
        "Open or collapse the sidebar to navigate or get more space.",
        "Abra ou recolha o menu lateral para navegar ou ganhar espaço.",
      ),
    );
  return steps;
}
