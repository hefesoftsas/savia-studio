import { useMessages } from "@/i18n/core";
import { GuidedTour } from "@/components/tour/guided-tour";
const messages = {
  workspace: ["Elige el espacio", "Choose the workspace", "Escolha o espaço"],
  workspaceText: [
    "Comprueba el espacio antes de empezar. Cada uno tiene sus propios miembros y roles.",
    "Check the workspace first. Each has its own members and roles.",
    "Confira o espaço antes de começar. Cada um tem seus próprios membros e perfis.",
  ],
  tabs: [
    "¿Qué quieres hacer?",
    "What do you want to do?",
    "O que você quer fazer?",
  ],
  tabsText: [
    "En Miembros cambias el acceso de una persona. En Roles defines permisos para un grupo. Auditoría muestra quién cambió qué.",
    "Use Members for individual access, Roles for groups of permissions and Audit to see who changed what.",
    "Em Membros você altera acessos individuais. Em Perfis agrupa permissões. Auditoria mostra quem alterou o quê.",
  ],
  member: ["Busca a una persona", "Find a person", "Encontre uma pessoa"],
  memberText: [
    "Busca por nombre o correo y selecciona al usuario. Verás sus accesos y podrás añadir o quitar permisos. Vuelve a abrir la guía para recorrer esos controles.",
    "Search by name or email and select a user to review or change access. Reopen the tour to explore those controls.",
    "Busque por nome ou e-mail e selecione uma pessoa para revisar ou alterar acessos. Reabra o guia para explorar esses controles.",
  ],
  effective: [
    "Comprueba el acceso actual",
    "Check current access",
    "Confira o acesso atual",
  ],
  effectiveText: [
    "Permisos efectivos reúne lo que esta persona ya puede hacer por sus roles y otras asignaciones. Los cambios sin guardar aún no aparecen aquí.",
    "Effective permissions shows access already granted by roles and other assignments. Unsaved changes are excluded.",
    "Permissões efetivas mostra o acesso já concedido por perfis e outras atribuições. Alterações não salvas não aparecem aqui.",
  ],
  available: ["Añade un acceso", "Add access", "Adicione um acesso"],
  availableText: [
    "Busca un rol o permiso. Arrástralo al panel de la persona o pulsa +. Un rol agrupa varias acciones, como leer y editar.",
    "Find a role or permission. Drag it to the person's panel or press +. A role groups actions such as reading and editing.",
    "Busque um perfil ou permissão. Arraste para o painel da pessoa ou toque em +. Um perfil agrupa ações como ler e editar.",
  ],
  selected: [
    "Revisa la selección",
    "Review your selection",
    "Revise a seleção",
  ],
  selectedText: [
    "Pulsa × para quitar una asignación. Si añades permisos de datos, elige también los campos permitidos. Otros roles pueden seguir dando acceso.",
    "Use × to remove an assignment. For data permissions choose the allowed fields too. Other roles may still grant access.",
    "Use × para remover uma atribuição. Para dados, escolha também os campos permitidos. Outros perfis ainda podem conceder acesso.",
  ],
  save: [
    "Guarda cuando estés listo",
    "Save when ready",
    "Salve quando terminar",
  ],
  saveText: [
    "Revisa los cambios antes de guardar. Los permisos individuales se guardan como un rol nuevo para esta persona. La guía no guarda nada.",
    "Check changes before saving. Individual permissions become a new role for this person. The tour saves nothing.",
    "Confira as alterações antes de salvar. Permissões individuais viram um novo perfil para esta pessoa. O guia não salva nada.",
  ],
  create: ["Crea un rol a medida", "Create a custom role", "Crie um perfil"],
  createText: [
    "Por ejemplo, crea un rol de consulta para quienes solo necesitan leer. Después de guardarlo, asígnalo desde Miembros.",
    "For example, create a reviewer role for people who only need to read. Save it and assign it in Members.",
    "Por exemplo, crie um perfil de consulta para quem só precisa ler. Salve e atribua em Membros.",
  ],
  roles: ["Elige un rol", "Select a role", "Escolha um perfil"],
  rolesText: [
    "Selecciona un rol para revisar sus permisos. Los roles protegidos tienen permisos fijos.",
    "Select a role to check its permissions. Protected roles have fixed permissions.",
    "Escolha um perfil para conferir as permissões. Perfis protegidos têm permissões fixas.",
  ],
  users: [
    "¿Quién tiene este rol?",
    "Who has this role?",
    "Quem tem este perfil?",
  ],
  usersText: [
    "Abre la lista para ver las personas que tienen este rol. Para gestionar el acceso de una persona, ve a Miembros.",
    "Open the list to see who has the role. Manage individual access in Members.",
    "Abra a lista para ver quem tem o perfil. Gerencie acessos individuais em Membros.",
  ],
  inspect: [
    "Consulta los permisos",
    "Inspect permissions",
    "Confira as permissões",
  ],
  inspectText: [
    "Abre el detalle y busca un recurso. Pantalla indica el acceso a la vista y Datos indica las acciones sobre sus registros.",
    "Open the details and find a resource. Page shows access to the view and Data shows actions on its records.",
    "Abra os detalhes e busque um recurso. Página mostra o acesso à tela e Dados mostra as ações sobre registros.",
  ],
  name: ["Identifica el rol", "Name the role", "Identifique o perfil"],
  nameText: [
    "Usa un identificador corto, como lector, y un nombre que el equipo reconozca, como Consulta de ofertas.",
    "Use a short ID like reviewer and a recognizable name like Bid reviewer.",
    "Use um identificador curto como leitor e um nome claro como Consulta de propostas.",
  ],
  actions: ["Elige las acciones", "Choose actions", "Escolha as ações"],
  actionsText: [
    "Abre un recurso, marca las acciones necesarias y revisa los campos y registros permitidos antes de guardar.",
    "Open a resource, select the actions needed and review allowed fields and records before saving.",
    "Abra um recurso, selecione as ações e confira os campos e registros permitidos antes de salvar.",
  ],
  history: [
    "Investiga un cambio",
    "Trace a change",
    "Investigue uma alteração",
  ],
  historyText: [
    "Usa los filtros para encontrar un cambio. Abre el evento para revisar sus detalles sin modificar permisos.",
    "Filter to find a change. Open the event for details without changing permissions.",
    "Use os filtros para encontrar uma alteração. Abra o evento para conferir detalhes sem alterar permissões.",
  ],
} as const;
export function AccessTour() {
  const t = useMessages(messages);
  return (
    <GuidedTour
      resolve={(button) =>
        Array.from(
          button
            .closest("main")!
            .querySelectorAll<HTMLElement>("[data-access-tour]"),
        )
          .filter((el) => el.getClientRects().length && !el.closest("[hidden]"))
          .map((target) => {
            const key = target.dataset.accessTour as keyof typeof messages;
            return {
              target,
              title: t(key),
              text: t((key + "Text") as keyof typeof messages),
            };
          })
      }
    />
  );
}
