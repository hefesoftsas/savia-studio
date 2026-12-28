import { recordListMessages } from "./record-list";
import type { MessageCatalog } from "../core";

export const recordsMessages = {
  ...recordListMessages,
  "El servidor rechazó el cambio. Tu edición sigue guardada en este dispositivo.":
    [
      "El servidor rechazó el cambio. Tu edición sigue guardada en este dispositivo.",
      "The server rejected this change. Your edit is still saved on this device.",
      "O servidor rejeitou a alteração. Sua edição continua salva neste dispositivo.",
    ],
  "No se pudo reintentar el envío. Tu edición sigue en este dispositivo.": [
    "No se pudo reintentar el envío. Tu edición sigue en este dispositivo.",
    "Could not retry sending. Your edit is still on this device.",
    "Não foi possível tentar o envio novamente. Sua edição continua neste dispositivo.",
  ],
  Abrir: ["Abrir", "Open", "Abrir"],
  Actual: ["Actual", "Current", "Atual"],
  "Actualizado:": ["Actualizado:", "Updated:", "Atualizado:"],
  "Actualizar actividad": [
    "Actualizar actividad",
    "Refresh activity",
    "Atualizar atividade",
  ],
  "Actualizar historial": [
    "Actualizar historial",
    "Refresh history",
    "Atualizar histórico",
  ],
  "Acuerdos, contexto y próximos pasos…": [
    "Acuerdos, contexto y próximos pasos…",
    "Agreements, context and next steps…",
    "Acordos, contexto e próximos passos…",
  ],
  Adjunta: ["Adjunta", "Attach", "Anexe"],
  Adjuntar: ["Adjuntar", "Attach", "Anexar"],
  "Adjuntar archivo": ["Adjuntar archivo", "Attach file", "Anexar arquivo"],
  Anteriores: ["Anteriores", "Older", "Anteriores"],
  Antes: ["Antes", "Before", "Antes"],
  "Antes del cambio": [
    "Antes del cambio",
    "Before the change",
    "Antes da alteração",
  ],
  "Aplica los cambios y guarda el formulario principal para confirmarlos. Las relaciones anidadas y los archivos se editan desde el registro original.":
    [
      "Aplica los cambios y guarda el formulario principal para confirmarlos. Las relaciones anidadas y los archivos se editan desde el registro original.",
      "Apply the changes and save the main form to confirm them. Edit nested relationships and files from the original record.",
      "Aplique as alterações e salve o formulário principal para confirmá-las. Edite relações aninhadas e arquivos no registro original.",
    ],
  "Archivos guardados": [
    "Archivos guardados",
    "Saved files",
    "Arquivos salvos",
  ],
  Atrás: ["Atrás", "Back", "Voltar"],
  "Añadir consulta": ["Añadir consulta", "Add query", "Adicionar consulta"],
  "Aún no hay actividad registrada.": [
    "Aún no hay actividad registrada.",
    "No activity recorded yet.",
    "Ainda não há atividade registrada.",
  ],
  "Bloque visual": ["Bloque visual", "Visual block", "Bloco visual"],
  "Borrador recuperado. Se conservan las versiones originales.": [
    "Borrador recuperado. Se conservan las versiones originales.",
    "Draft recovered. Original versions are preserved.",
    "Rascunho recuperado. As versões originais são preservadas.",
  ],
  "Buscando direcciones…": [
    "Buscando direcciones…",
    "Searching addresses…",
    "Buscando endereços…",
  ],
  "Buscando registros…": [
    "Buscando registros…",
    "Searching records…",
    "Buscando registros…",
  ],
  "Buscar consulta": ["Buscar consulta", "Search queries", "Buscar consulta"],
  "Buscar dirección…": [
    "Buscar dirección…",
    "Search addresses…",
    "Buscar endereço…",
  ],
  "Buscar entre opciones cargadas…": [
    "Buscar entre opciones cargadas…",
    "Search loaded options…",
    "Buscar nas opções carregadas…",
  ],
  "Buscar eventos del campo": [
    "Buscar eventos del campo",
    "Search field events",
    "Buscar eventos do campo",
  ],
  "Buscar opción…": ["Buscar opción…", "Search options…", "Buscar opção…"],
  "Buscar por nombre, id u operationId…": [
    "Buscar por nombre, id u operationId…",
    "Search by name, ID or operationId…",
    "Buscar por nome, ID ou operationId…",
  ],
  "Buscar registros relacionados": [
    "Buscar registros relacionados",
    "Search related records",
    "Buscar registros relacionados",
  ],
  "Buscar registros…": [
    "Buscar registros…",
    "Search records…",
    "Buscar registros…",
  ],
  "Buscar…": ["Buscar…", "Search…", "Buscar…"],
  "Campos restaurados. Se guardó una nueva edición.": [
    "Campos restaurados. Se guardó una nueva edición.",
    "Fields restored. A new revision was saved.",
    "Campos restaurados. Uma nova edição foi salva.",
  ],
  "Conéctate para consultar los archivos adjuntos.": [
    "Conéctate para consultar los archivos adjuntos.",
    "Connect to view attachments.",
    "Conecte-se para consultar os anexos.",
  ],
  "Cargando archivos…": [
    "Cargando archivos…",
    "Loading files…",
    "Carregando arquivos…",
  ],
  "Cargando cambios…": [
    "Cargando cambios…",
    "Loading changes…",
    "Carregando alterações…",
  ],
  "Cargando campos…": [
    "Cargando campos…",
    "Loading fields…",
    "Carregando campos…",
  ],
  "Cargando historial…": [
    "Cargando historial…",
    "Loading history…",
    "Carregando histórico…",
  ],
  "Cargando relaciones…": [
    "Cargando relaciones…",
    "Loading relationships…",
    "Carregando relações…",
  ],
  "Cargar más opciones": [
    "Cargar más opciones",
    "Load more options",
    "Carregar mais opções",
  ],
  Cerrar: ["Cerrar", "Close", "Fechar"],
  "Cerrar edición": ["Cerrar edición", "Close editor", "Fechar edição"],
  "Clear rating": ["Borrar calificación", "Clear rating", "Limpar avaliação"],
  "Compara con el registro actual y selecciona los campos. Se guardará una nueva edición; los demás campos se conservarán. Requiere conexión y sincronización sin pendientes.":
    [
      "Compara con el registro actual y selecciona los campos. Se guardará una nueva edición; los demás campos se conservarán. Requiere conexión y sincronización sin pendientes.",
      "Compare with the current record and select fields. A new revision will be saved; other fields will be preserved. Requires a connection and no pending synchronization.",
      "Compare com o registro atual e selecione os campos. Uma nova edição será salva; os demais campos serão preservados. Requer conexão e sincronização sem pendências.",
    ],
  "Configura HTML o JavaScript en las propiedades del campo.": [
    "Configura HTML o JavaScript en las propiedades del campo.",
    "Configure HTML or JavaScript in the field properties.",
    "Configure HTML ou JavaScript nas propriedades do campo.",
  ],
  "Configura el texto en las propiedades del campo.": [
    "Configura el texto en las propiedades del campo.",
    "Configure the text in the field properties.",
    "Configure o texto nas propriedades do campo.",
  ],
  "Conservación para nuevos cambios:": [
    "Conservación para nuevos cambios:",
    "Retention for new changes:",
    "Retenção para novas alterações:",
  ],
  "Consultando…": ["Consultando…", "Querying…", "Consultando…"],
  Continuar: ["Continuar", "Continue", "Continuar"],
  "Correo recibido o enviado": [
    "Correo recibido o enviado",
    "Incoming or outgoing email",
    "Email recebido ou enviado",
  ],
  "Creado:": ["Creado:", "Created:", "Criado:"],
  "Crear relacionado": [
    "Crear relacionado",
    "Create related record",
    "Criar registro relacionado",
  ],
  Cuando: ["Cuando", "When", "Quando"],
  "Depende de": ["Depende de", "Depends on", "Depende de"],
  "Descartar borrador y recargar": [
    "Descartar borrador y recargar",
    "Discard draft and reload",
    "Descartar rascunho e recarregar",
  ],
  Después: ["Después", "After", "Depois"],
  "Después del cambio": [
    "Después del cambio",
    "After the change",
    "Depois da alteração",
  ],
  Desvincular: ["Desvincular", "Unlink", "Desvincular"],
  "Desvincular conserva ambos registros; elimina únicamente la asociación.": [
    "Desvincular conserva ambos registros; elimina únicamente la asociación.",
    "Unlinking preserves both records and removes only the association.",
    "Desvincular preserva ambos os registros e remove apenas a associação.",
  ],
  "Detalle de la actividad": [
    "Detalle de la actividad",
    "Activity details",
    "Detalhes da atividade",
  ],
  Editar: ["Editar", "Edit", "Editar"],
  "Editar relacionado": [
    "Editar relacionado",
    "Edit related record",
    "Editar registro relacionado",
  ],
  "Editor HTML y JavaScript": [
    "Editor HTML y JavaScript",
    "HTML and JavaScript editor",
    "Editor HTML e JavaScript",
  ],
  "El archivo se cargará ahora y se asociará al guardar el registro.": [
    "El archivo se cargará ahora y se asociará al guardar el registro.",
    "The file will upload now and be linked when the record is saved.",
    "O arquivo será enviado agora e vinculado ao salvar o registro.",
  ],
  "Eliminar actividad": [
    "Eliminar actividad",
    "Delete activity",
    "Excluir atividade",
  ],
  "Escribe al menos 3 caracteres para buscar direcciones.": [
    "Escribe al menos 3 caracteres para buscar direcciones.",
    "Enter at least 3 characters to search addresses.",
    "Digite pelo menos 3 caracteres para buscar endereços.",
  ],
  "Este objeto no tiene relaciones configuradas.": [
    "Este objeto no tiene relaciones configuradas.",
    "This object has no configured relationships.",
    "Este objeto não tem relações configuradas.",
  ],
  "Eventos HTML disponibles": [
    "Eventos HTML disponibles",
    "Available HTML events",
    "Eventos HTML disponíveis",
  ],
  "Eventos del campo": [
    "Eventos del campo",
    "Field events",
    "Eventos do campo",
  ],
  "Ficha del registro": [
    "Ficha del registro",
    "Record details",
    "Detalhes do registro",
  ],
  "Filtra por nombre o identificador del request y elige la operación de lookup que quieres vincular a este campo.":
    [
      "Filtra por nombre o identificador del request y elige la operación de lookup que quieres vincular a este campo.",
      "Filter by request name or identifier and choose the lookup operation to link to this field.",
      "Filtre pelo nome ou identificador da requisição e escolha a operação de consulta a vincular a este campo.",
    ],
  Guardar: ["Guardar", "Save", "Salvar"],
  HTML: ["HTML", "HTML", "HTML"],
  "Hasta 5 MB por archivo y 50 adjuntos por registro.": [
    "Hasta 5 MB por archivo y 50 adjuntos por registro.",
    "Up to 5 MB per file and 50 attachments per record.",
    "Até 5 MB por arquivo e 50 anexos por registro.",
  ],
  "Historial de cambios": [
    "Historial de cambios",
    "Change history",
    "Histórico de alterações",
  ],
  "Historial del registro": [
    "Historial del registro",
    "Record history",
    "Histórico do registro",
  ],
  "ID:": ["ID:", "ID:", "ID:"],
  "JavaScript (opcional)": [
    "JavaScript (opcional)",
    "JavaScript (optional)",
    "JavaScript (opcional)",
  ],
  "KB ·": ["KB ·", "KB ·", "KB ·"],
  "Listo, tus respuestas se guardaron.": [
    "Listo, tus respuestas se guardaron.",
    "Your responses have been saved.",
    "Suas respostas foram salvas.",
  ],
  Llamada: ["Llamada", "Call", "Ligação"],
  "Los cambios se guardan con el formulario principal. Desvincular conserva el registro original.":
    [
      "Los cambios se guardan con el formulario principal. Desvincular conserva el registro original.",
      "Changes are saved with the main form. Unlinking preserves the original record.",
      "As alterações são salvas com o formulário principal. Desvincular preserva o registro original.",
    ],
  "Los cambios se incluyen al guardar el formulario principal. Los archivos y las relaciones anidadas se editan desde el registro original.":
    [
      "Los cambios se incluyen al guardar el formulario principal. Los archivos y las relaciones anidadas se editan desde el registro original.",
      "Changes are included when saving the main form. Edit files and nested relationships from the original record.",
      "As alterações são incluídas ao salvar o formulário principal. Edite arquivos e relações aninhadas no registro original.",
    ],
  "Los datos actuales contienen más coincidencias de las permitidas por esta relación. Revisa sus campos y cardinalidad.":
    [
      "Los datos actuales contienen más coincidencias de las permitidas por esta relación. Revisa sus campos y cardinalidad.",
      "Current data contains more matches than this relationship allows. Review its fields and cardinality.",
      "Os dados atuais contêm mais correspondências do que esta relação permite. Revise seus campos e cardinalidade.",
    ],
  "Marca qué opciones se ofrecen para cada respuesta del campo anterior. Al cambiarla, se limpia cualquier selección incompatible.":
    [
      "Marca qué opciones se ofrecen para cada respuesta del campo anterior. Al cambiarla, se limpia cualquier selección incompatible.",
      "Choose which options are offered for each answer in the previous field. Changing it clears incompatible selections.",
      "Escolha as opções oferecidas para cada resposta do campo anterior. Alterá-la limpa seleções incompatíveis.",
    ],
  "Más recientes": ["Más recientes", "Newest", "Mais recentes"],
  Máximo: ["Máximo", "Maximum", "Máximo"],
  "No hay cambios conservados. El seguimiento empieza al activarlo y no incluye cambios anteriores.":
    [
      "No hay cambios conservados. El seguimiento empieza al activarlo y no incluye cambios anteriores.",
      "No retained changes. Tracking starts when enabled and does not include earlier changes.",
      "Nenhuma alteração retida. O acompanhamento começa ao ativá-lo e não inclui alterações anteriores.",
    ],
  "No hay campos que puedas restaurar en este cambio.": [
    "No hay campos que puedas restaurar en este cambio.",
    "There are no fields you can restore in this change.",
    "Não há campos que você possa restaurar nesta alteração.",
  ],
  "No hay coincidencias.": [
    "No hay coincidencias.",
    "No matches.",
    "Nenhuma correspondência.",
  ],
  "No hay registros coincidentes.": [
    "No hay registros coincidentes.",
    "No matching records.",
    "Nenhum registro correspondente.",
  ],
  "No hay registros disponibles en esta página.": [
    "No hay registros disponibles en esta página.",
    "No records available on this page.",
    "Nenhum registro disponível nesta página.",
  ],
  "No hay valores de campos disponibles para este evento.": [
    "No hay valores de campos disponibles para este evento.",
    "No field values available for this event.",
    "Nenhum valor de campo disponível para este evento.",
  ],
  "No options configured.": [
    "No hay opciones configuradas.",
    "No options configured.",
    "Nenhuma opção configurada.",
  ],
  "No se pudieron cargar las opciones.": [
    "No se pudieron cargar las opciones.",
    "Options could not be loaded.",
    "Não foi possível carregar as opções.",
  ],
  "No se pudieron cargar sugerencias de dirección.": [
    "No se pudieron cargar sugerencias de dirección.",
    "Address suggestions could not be loaded.",
    "Não foi possível carregar sugestões de endereço.",
  ],
  Nota: ["Nota", "Note", "Nota"],
  Opcional: ["Opcional", "Optional", "Opcional"],
  "Opciones dependientes": [
    "Opciones dependientes",
    "Dependent options",
    "Opções dependentes",
  ],
  Paso: ["Paso", "Step", "Etapa"],
  "Pasos del formulario": [
    "Pasos del formulario",
    "Form steps",
    "Etapas do formulário",
  ],
  "Preparando comparación…": [
    "Preparando comparación…",
    "Preparing comparison…",
    "Preparando comparação…",
  ],
  "Progreso del formulario": [
    "Progreso del formulario",
    "Form progress",
    "Progresso do formulário",
  ],
  "Puedes continuar con tu trabajo.": [
    "Puedes continuar con tu trabajo.",
    "You can continue your work.",
    "Você pode continuar seu trabalho.",
  ],
  Página: ["Página", "Page", "Página"],
  "Páginas de registros relacionados": [
    "Páginas de registros relacionados",
    "Related record pages",
    "Páginas de registros relacionados",
  ],
  "Páginas del historial": [
    "Páginas del historial",
    "History pages",
    "Páginas do histórico",
  ],
  "Referencia:": ["Referencia:", "Reference:", "Referência:"],
  Registrar: ["Registrar", "Record", "Registrar"],
  Registro: ["Registro", "Record", "Registro"],
  "Registro de": ["Registro de", "Record of", "Registro de"],
  "Registros disponibles": [
    "Registros disponibles",
    "Available records",
    "Registros disponíveis",
  ],
  "Registros relacionados": [
    "Registros relacionados",
    "Related records",
    "Registros relacionados",
  ],
  "Reintentar detalle": [
    "Reintentar detalle",
    "Retry details",
    "Tentar carregar detalhes novamente",
  ],
  "Restaurar campos": [
    "Restaurar campos",
    "Restore fields",
    "Restaurar campos",
  ],
  Reunión: ["Reunión", "Meeting", "Reunião"],
  "Revisar comparación de nuevo": [
    "Revisar comparación de nuevo",
    "Review comparison again",
    "Revisar comparação novamente",
  ],
  "Se guardará al completar el último paso.": [
    "Se guardará al completar el último paso.",
    "It will be saved after completing the final step.",
    "Será salvo ao concluir a última etapa.",
  ],
  "Seleccionar registro": [
    "Seleccionar registro",
    "Select record",
    "Selecionar registro",
  ],
  "Seleccionar…": ["Seleccionar…", "Select…", "Selecionar…"],
  "Sin coincidencias.": [
    "Sin coincidencias.",
    "No matches.",
    "Nenhuma correspondência.",
  ],
  "Sin completar": ["Sin completar", "Incomplete", "Incompleto"],
  "Sin dependencia": ["Sin dependencia", "No dependency", "Sem dependência"],
  "Sin registros relacionados. Crea uno o vincula uno existente.": [
    "Sin registros relacionados. Crea uno o vincula uno existente.",
    "No related records. Create one or link an existing record.",
    "Nenhum registro relacionado. Crie um ou vincule um existente.",
  ],
  "Sin registros vinculados en esta página.": [
    "Sin registros vinculados en esta página.",
    "No linked records on this page.",
    "Nenhum registro vinculado nesta página.",
  ],
  "Sin relación": ["Sin relación", "No relationship", "Sem relação"],
  "Sin seleccionar": ["Sin seleccionar", "Not selected", "Não selecionado"],
  "Texto truncado (máximo 2048 caracteres)": [
    "Texto truncado (máximo 2048 caracteres)",
    "Truncated text (maximum 2048 characters)",
    "Texto truncado (máximo de 2048 caracteres)",
  ],
  "Tipos de registros relacionados": [
    "Tipos de registros relacionados",
    "Related record types",
    "Tipos de registros relacionados",
  ],
  "Todavía no hay archivos adjuntos.": [
    "Todavía no hay archivos adjuntos.",
    "No attachments yet.",
    "Ainda não há anexos.",
  ],
  "Valor a recuperar": [
    "Valor a recuperar",
    "Value to restore",
    "Valor a restaurar",
  ],
  "Valores a recuperar": [
    "Valores a recuperar",
    "Values to restore",
    "Valores a restaurar",
  ],
  "Valores de los campos seleccionados al guardar cada cambio.": [
    "Valores de los campos seleccionados al guardar cada cambio.",
    "Values of selected fields when each change is saved.",
    "Valores dos campos selecionados ao salvar cada alteração.",
  ],
  "Ver cambios · versión": [
    "Ver cambios · versión",
    "View changes · version",
    "Ver alterações · versão",
  ],
  "Vincular existente": [
    "Vincular existente",
    "Link existing",
    "Vincular existente",
  ],
  "días.": ["días.", "days.", "dias."],
  "por archivo": ["por archivo", "per file", "por arquivo"],
  "· Versión": ["· Versión", "· Version", "· Versão"],
  "Calculado automáticamente": [
    "Calculado automáticamente",
    "Calculated automatically",
    "Calculado automaticamente",
  ],
  "Selecciona primero el campo del que depende.": [
    "Selecciona primero el campo del que depende.",
    "Select the parent field first.",
    "Selecione primeiro o campo do qual depende.",
  ],
  "Opciones según la selección anterior.": [
    "Opciones según la selección anterior.",
    "Options based on the previous selection.",
    "Opções conforme a seleção anterior.",
  ],
  "No hay opciones para la selección anterior.": [
    "No hay opciones para la selección anterior.",
    "No options for the previous selection.",
    "Nenhuma opção para a seleção anterior.",
  ],
  Crear: ["Crear", "Create", "Criar"],
  "Archivo adjunto": ["Archivo adjunto", "Attachment", "Anexo"],
  "Guardar registro": ["Guardar registro", "Save record", "Salvar registro"],
  "Revisa este campo": [
    "Revisa este campo",
    "Review this field",
    "Revise este campo",
  ],
  "Revisa los campos del registro relacionado antes de guardar.": [
    "Revisa los campos del registro relacionado antes de guardar.",
    "Review the related record fields before saving.",
    "Revise os campos do registro relacionado antes de salvar.",
  ],
  "Revisa los campos señalados antes de continuar.": [
    "Revisa los campos señalados antes de continuar.",
    "Review the highlighted fields before continuing.",
    "Revise os campos indicados antes de continuar.",
  ],
  "Revisa los campos señalados antes de guardar.": [
    "Revisa los campos señalados antes de guardar.",
    "Review the highlighted fields before saving.",
    "Revise os campos indicados antes de salvar.",
  ],
  "Espera a que termine la carga de los archivos.": [
    "Espera a que termine la carga de los archivos.",
    "Wait for the files to finish uploading.",
    "Aguarde o término do envio dos arquivos.",
  ],
  "Estamos volviendo a cargar un adjunto. Guarda cuando termine.": [
    "Estamos volviendo a cargar un adjunto. Guarda cuando termine.",
    "We’re uploading an attachment again. Save when it finishes.",
    "Estamos reenviando um anexo. Salve após o envio.",
  ],
  "Revisa los archivos antes de guardar. Uno o más no se pudieron cargar.": [
    "Revisa los archivos antes de guardar. Uno o más no se pudieron cargar.",
    "Review the files before saving. One or more could not be uploaded.",
    "Revise os arquivos antes de salvar. Não foi possível enviar um ou mais arquivos.",
  ],
  "No se pudieron asociar los archivos al registro. Inténtalo de nuevo.": [
    "No se pudieron asociar los archivos al registro. Inténtalo de nuevo.",
    "Files could not be linked to the record. Try again.",
    "Não foi possível vincular os arquivos ao registro. Tente novamente.",
  ],
  "No se pudieron preparar los archivos para R2. Guarda el registro e inténtalo de nuevo.":
    [
      "No se pudieron preparar los archivos para R2. Guarda el registro e inténtalo de nuevo.",
      "Files could not be prepared for R2. Save the record and try again.",
      "Não foi possível preparar os arquivos para R2. Salve o registro e tente novamente.",
    ],
  "Siguiente paso": ["Siguiente paso", "Next step", "Próxima etapa"],
  "Cargando…": ["Cargando…", "Loading…", "Carregando…"],
  "Hay una respuesta que necesita tu atención.": [
    "Hay una respuesta que necesita tu atención.",
    "An answer needs your attention.",
    "Uma resposta precisa da sua atenção.",
  ],
  "Revisión final": ["Revisión final", "Final review", "Revisão final"],
  "Antes de terminar": [
    "Antes de terminar",
    "Before finishing",
    "Antes de terminar",
  ],
  "¿Todo está bien?": [
    "¿Todo está bien?",
    "Does everything look right?",
    "Está tudo certo?",
  ],
  "Revisa tus respuestas. Puedes cambiar cualquiera antes de guardar.": [
    "Revisa tus respuestas. Puedes cambiar cualquiera antes de guardar.",
    "Review your answers. You can change any of them before saving.",
    "Revise suas respostas. Você pode alterar qualquer uma antes de salvar.",
  ],
  "Completa esta respuesta para continuar.": [
    "Completa esta respuesta para continuar.",
    "Complete this answer to continue.",
    "Complete esta resposta para continuar.",
  ],
  "Puedes responder ahora o continuar sin este dato.": [
    "Puedes responder ahora o continuar sin este dato.",
    "You can answer now or continue without this information.",
    "Você pode responder agora ou continuar sem este dado.",
  ],
  "Volver a la revisión": [
    "Volver a la revisión",
    "Back to review",
    "Voltar à revisão",
  ],
  "Revisar respuestas": [
    "Revisar respuestas",
    "Review answers",
    "Revisar respostas",
  ],
  "Selecciona y continúa": [
    "Selecciona y continúa",
    "Select and continue",
    "Selecione e continue",
  ],
  "Usa ↑ ↓ para elegir": [
    "Usa ↑ ↓ para elegir",
    "Use ↑ ↓ to choose",
    "Use ↑ ↓ para escolher",
  ],
  "Espacio para cambiar": [
    "Espacio para cambiar",
    "Space to toggle",
    "Espaço para alternar",
  ],
  "Pulsa Enter": ["Pulsa Enter", "Press Enter", "Pressione Enter"],
  "Puedes volver atrás en cualquier momento.": [
    "Puedes volver atrás en cualquier momento.",
    "You can go back at any time.",
    "Você pode voltar a qualquer momento.",
  ],
  "Correo registrado": [
    "Correo registrado",
    "Email recorded",
    "Email registrado",
  ],
  "Registro actualizado": [
    "Registro actualizado",
    "Record updated",
    "Registro atualizado",
  ],
  "Tarea programada": ["Tarea programada", "Task scheduled", "Tarefa agendada"],
  "Tarea actualizada": [
    "Tarea actualizada",
    "Task updated",
    "Tarefa atualizada",
  ],
  "Tarea completada": [
    "Tarea completada",
    "Task completed",
    "Tarefa concluída",
  ],
  "Archivo adjuntado": [
    "Archivo adjuntado",
    "File attached",
    "Arquivo anexado",
  ],
  "Archivo eliminado": [
    "Archivo eliminado",
    "File deleted",
    "Arquivo excluído",
  ],
  "Datos actualizados": [
    "Datos actualizados",
    "Data updated",
    "Dados atualizados",
  ],
  "Cambio guardado en el historial del registro.": [
    "Cambio guardado en el historial del registro.",
    "Change saved in the record history.",
    "Alteração salva no histórico do registro.",
  ],
  Información: ["Información", "Information", "Informações"],
  Relaciones: ["Relaciones", "Relationships", "Relações"],
  Actividad: ["Actividad", "Activity", "Atividade"],
  Tareas: ["Tareas", "Tasks", "Tarefas"],
  "Actividad registrada": [
    "Actividad registrada",
    "Activity recorded",
    "Atividade registrada",
  ],
  "El archivo debe pesar entre 1 byte y 5 MB.": [
    "El archivo debe pesar entre 1 byte y 5 MB.",
    "The file must be between 1 byte and 5 MB.",
    "O arquivo deve ter entre 1 byte e 5 MB.",
  ],
  "No se pudo cargar el archivo.": [
    "No se pudo cargar el archivo.",
    "The file could not be uploaded.",
    "Não foi possível enviar o arquivo.",
  ],
  "Archivo guardado": ["Archivo guardado", "File saved", "Arquivo salvo"],
  "No se pudo cargar el registro. Reintenta.": [
    "No se pudo cargar el registro. Reintenta.",
    "The record could not be loaded. Retry.",
    "Não foi possível carregar o registro. Tente novamente.",
  ],
  "Cargando copia…": ["Cargando copia…", "Loading copy…", "Carregando cópia…"],
  Duplicar: ["Duplicar", "Duplicate", "Duplicar"],
  "Registros vinculados a esta cotización.": [
    "Registros vinculados a esta cotización.",
    "Records linked to this quote.",
    "Registros vinculados a esta cotação.",
  ],
  "Referencias de este registro y objetos que apuntan a él.": [
    "Referencias de este registro y objetos que apuntan a él.",
    "References from this record and objects that point to it.",
    "Referências deste registro e objetos que apontam para ele.",
  ],
  "Relacionados con este registro": [
    "Relacionados con este registro",
    "Related to this record",
    "Relacionados a este registro",
  ],
  "Referencias de este registro": [
    "Referencias de este registro",
    "References from this record",
    "Referências deste registro",
  ],
  "Sin registros relacionados.": [
    "Sin registros relacionados.",
    "No related records.",
    "Nenhum registro relacionado.",
  ],
  "Guardar actividad": [
    "Guardar actividad",
    "Save activity",
    "Salvar atividade",
  ],
  Usuario: ["Usuario", "User", "Usuário"],
  Flujo: ["Flujo", "Workflow", "Fluxo"],
  "Formulario público": [
    "Formulario público",
    "Public form",
    "Formulário público",
  ],
  Sistema: ["Sistema", "System", "Sistema"],
  "No disponible": ["No disponible", "Unavailable", "Indisponível"],
  "Sin valor": ["Sin valor", "No value", "Sem valor"],
  "La captura está desactivada; los cambios guardados se conservan hasta su vencimiento.":
    [
      "La captura está desactivada; los cambios guardados se conservan hasta su vencimiento.",
      "Capture is disabled; saved changes are retained until expiration.",
      "A captura está desativada; as alterações salvas são mantidas até o vencimento.",
    ],
  "Autor no disponible": [
    "Autor no disponible",
    "Author unavailable",
    "Autor indisponível",
  ],
  "Sin cambios de campos visibles.": [
    "Sin cambios de campos visibles.",
    "No visible field changes.",
    "Nenhuma alteração de campo visível.",
  ],
  "No se pudo confirmar la restauración. Revisa el registro antes de reintentar.":
    [
      "No se pudo confirmar la restauración. Revisa el registro antes de reintentar.",
      "The restore could not be confirmed. Review the record before retrying.",
      "Não foi possível confirmar a restauração. Revise o registro antes de tentar novamente.",
    ],
  "No restaurable: valor ausente o truncado.": [
    "No restaurable: valor ausente o truncado.",
    "Cannot restore: value missing or truncated.",
    "Não restaurável: valor ausente ou truncado.",
  ],
  "Restaurando…": ["Restaurando…", "Restoring…", "Restaurando…"],
  "Confirmar restauración": [
    "Confirmar restauración",
    "Confirm restore",
    "Confirmar restauração",
  ],
  "No se pudo actualizar la asociación. Intenta nuevamente.": [
    "No se pudo actualizar la asociación. Intenta nuevamente.",
    "The association could not be updated. Try again.",
    "Não foi possível atualizar a associação. Tente novamente.",
  ],
  "Cerrar selector": ["Cerrar selector", "Close picker", "Fechar seletor"],
  "Vincular registro": [
    "Vincular registro",
    "Link record",
    "Vincular registro",
  ],
  Vincular: ["Vincular", "Link", "Vincular"],
  "No hay registros relacionados en HubSpot.": [
    "No hay registros relacionados en HubSpot.",
    "No related records in HubSpot.",
    "Nenhum registro relacionado no HubSpot.",
  ],
  "No hay registros relacionados en %{value0}.": [
    "No hay registros relacionados en %{value0}.",
    "No related records in %{value0}.",
    "Nenhum registro relacionado no %{value0}.",
  ],
  "No se pudieron verificar todas las relaciones en HubSpot.": [
    "No se pudieron verificar todas las relaciones en HubSpot.",
    "Not all HubSpot relationships could be checked.",
    "Não foi possível verificar todas as relações no HubSpot.",
  ],
  "Esta colección aún no tiene relaciones. Puedes definirlas en Administración → Datos → Relaciones.":
    [
      "Esta colección aún no tiene relaciones. Puedes definirlas en Administración → Datos → Relaciones.",
      "This collection has no relationships yet. Define them in Administration → Data → Relationships.",
      "Esta coleção ainda não tem relações. Defina-as em Administração → Dados → Relações.",
    ],
  "Cargando opciones…": [
    "Cargando opciones…",
    "Loading options…",
    "Carregando opções…",
  ],
  "Deja sin seleccionar para usar el valor predeterminado de la base de datos.":
    [
      "Deja sin seleccionar para usar el valor predeterminado de la base de datos.",
      "Leave unselected to use the database default.",
      "Deixe sem selecionar para usar o valor padrão do banco de dados.",
    ],
  "Esta relación supera el límite de 100 registros. Edita sus vínculos desde la colección.":
    [
      "Esta relación supera el límite de 100 registros. Edita sus vínculos desde la colección.",
      "This relationship exceeds the 100-record limit. Edit its links from the collection.",
      "Esta relação excede o limite de 100 registros. Edite seus vínculos na coleção.",
    ],
  "No se pudieron cargar todos los vínculos. Reintenta antes de guardar.": [
    "No se pudieron cargar todos los vínculos. Reintenta antes de guardar.",
    "Not all links could be loaded. Retry before saving.",
    "Não foi possível carregar todos os vínculos. Tente novamente antes de salvar.",
  ],
  "No se pudo abrir el borrador local. Mantén el formulario abierto para conservar los cambios.":
    [
      "No se pudo abrir el borrador local. Mantén el formulario abierto para conservar los cambios.",
      "The local draft could not be opened. Keep the form open to preserve changes.",
      "Não foi possível abrir o rascunho local. Mantenha o formulário aberto para preservar as alterações.",
    ],
  "No se pudo recargar el registro.": [
    "No se pudo recargar el registro.",
    "The record could not be reloaded.",
    "Não foi possível recarregar o registro.",
  ],
  "No se pudo recargar el registro. Se conserva el borrador.": [
    "No se pudo recargar el registro. Se conserva el borrador.",
    "The record could not be reloaded. The draft is preserved.",
    "Não foi possível recarregar o registro. O rascunho foi preservado.",
  ],
  "Espera a que se carguen las relaciones antes de guardar.": [
    "Espera a que se carguen las relaciones antes de guardar.",
    "Wait for relationships to load before saving.",
    "Aguarde o carregamento das relações antes de salvar.",
  ],
  "Espera la confirmación de los vínculos antes de guardar los cambios.": [
    "Espera la confirmación de los vínculos antes de guardar los cambios.",
    "Wait for the related records to be confirmed before saving changes.",
    "Aguarde a confirmação dos registros relacionados antes de salvar as alterações.",
  ],
  "Cargar vínculos guardados": [
    "Cargar vínculos guardados",
    "Load saved links",
    "Carregar vínculos salvos",
  ],
  "El primer guardado sigue sin confirmarse. Reintenta con los mismos datos o vuelve a comprobar el guardado.":
    [
      "El primer guardado sigue sin confirmarse. Reintenta con los mismos datos o vuelve a comprobar el guardado.",
      "The first save is still unconfirmed. Retry with the same details or check the save again.",
      "O primeiro salvamento ainda não foi confirmado. Tente novamente com os mesmos dados ou verifique o salvamento.",
    ],
  "El formulario admite hasta 10 relaciones y 100 registros relacionados en total.":
    [
      "El formulario admite hasta 10 relaciones y 100 registros relacionados en total.",
      "The form supports up to 10 relationships and 100 related records in total.",
      "O formulário suporta até 10 relações e 100 registros relacionados no total.",
    ],
  "No se recibió confirmación del guardado. El borrador se conserva para reintentar.":
    [
      "No se recibió confirmación del guardado. El borrador se conserva para reintentar.",
      "Save confirmation was not received. The draft is preserved for retrying.",
      "A confirmação de salvamento não foi recebida. O rascunho foi preservado para tentar novamente.",
    ],
  "No se recibió el identificador del registro para guardar sus relaciones.": [
    "No se recibió el identificador del registro para guardar sus relaciones.",
    "The record identifier was not received to save its relationships.",
    "O identificador do registro não foi recebido para salvar suas relações.",
  ],
  "No se pudieron guardar las relaciones.": [
    "No se pudieron guardar las relaciones.",
    "Relationships could not be saved.",
    "Não foi possível salvar as relações.",
  ],
  "Seleccionar registros…": [
    "Seleccionar registros…",
    "Select records…",
    "Selecionar registros…",
  ],
  "Seleccionar registro…": [
    "Seleccionar registro…",
    "Select record…",
    "Selecionar registro…",
  ],
  "Máximo 100 registros relacionados por formulario.": [
    "Máximo 100 registros relacionados por formulario.",
    "Maximum 100 related records per form.",
    "Máximo de 100 registros relacionados por formulário.",
  ],
  "Esta relación admite un solo registro. Desvincula el actual para reemplazarlo.":
    [
      "Esta relación admite un solo registro. Desvincula el actual para reemplazarlo.",
      "This relationship allows one record. Unlink the current record to replace it.",
      "Esta relação permite apenas um registro. Desvincule o atual para substituí-lo.",
    ],
  "Ocultar registros": [
    "Ocultar registros",
    "Hide records",
    "Ocultar registros",
  ],
  "Mostrar registros": [
    "Mostrar registros",
    "Show records",
    "Mostrar registros",
  ],
  "Editado · sin guardar": [
    "Editado · sin guardar",
    "Edited · unsaved",
    "Editado · não salvo",
  ],
  "Nuevo · sin guardar": [
    "Nuevo · sin guardar",
    "New · unsaved",
    "Novo · não salvo",
  ],
  "Cambió la entrada; consulta de nuevo para completar los campos.": [
    "Cambió la entrada; consulta de nuevo para completar los campos.",
    "The input changed; query again to fill in the fields.",
    "A entrada mudou; consulte novamente para preencher os campos.",
  ],
  "La consulta no devolvió datos utilizables.": [
    "La consulta no devolvió datos utilizables.",
    "The query returned no usable data.",
    "A consulta não retornou dados utilizáveis.",
  ],
  "Campos actualizados con la respuesta de la consulta.": [
    "Campos actualizados con la respuesta de la consulta.",
    "Fields updated with the query response.",
    "Campos atualizados com a resposta da consulta.",
  ],
  Cambió: ["Cambió", "Changed", "Alterado"],
  "Cargando requests…": [
    "Cargando requests…",
    "Loading requests…",
    "Carregando requisições…",
  ],
  "No hay consultas disponibles": [
    "No hay consultas disponibles",
    "No queries available",
    "Nenhuma consulta disponível",
  ],
  "Buscar y añadir consulta…": [
    "Buscar y añadir consulta…",
    "Search and add query…",
    "Buscar e adicionar consulta…",
  ],
  "No quedan consultas disponibles para este campo.": [
    "No quedan consultas disponibles para este campo.",
    "No queries remain available for this field.",
    "Não há mais consultas disponíveis para este campo.",
  ],
  "Añadir…": ["Añadir…", "Add…", "Adicionar…"],
  "Buscar evento…": ["Buscar evento…", "Search events…", "Buscar evento…"],
  Completo: ["Completo", "Complete", "Completo"],
  "Sin eventos disponibles.": [
    "Sin eventos disponibles.",
    "No events available.",
    "Nenhum evento disponível.",
  ],
  "Punto de referencia": [
    "Punto de referencia",
    "Reference point",
    "Ponto de referência",
  ],
  "Ubicación aproximada detectada": [
    "Ubicación aproximada detectada",
    "Approximate location detected",
    "Localização aproximada detectada",
  ],
  "Centramos el mapa según tu red. Ajusta el marcador si hace falta.": [
    "Centramos el mapa según tu red. Ajusta el marcador si hace falta.",
    "We centered the map based on your network. Adjust the marker if needed.",
    "Centralizamos o mapa com base na sua rede. Ajuste o marcador se necessário.",
  ],
  "Ubicación detectada": [
    "Ubicación detectada",
    "Location detected",
    "Localização detectada",
  ],
  "Ajusta el marcador si necesitas corregir la dirección.": [
    "Ajusta el marcador si necesitas corregir la dirección.",
    "Adjust the marker if you need to correct the address.",
    "Ajuste o marcador se precisar corrigir o endereço.",
  ],
  "Geolocalización no disponible": [
    "Geolocalización no disponible",
    "Geolocation unavailable",
    "Geolocalização indisponível",
  ],
  "Marca el punto en el mapa o busca una dirección.": [
    "Marca el punto en el mapa o busca una dirección.",
    "Mark the point on the map or search for an address.",
    "Marque o ponto no mapa ou busque um endereço.",
  ],
  "Detectando tu ubicación": [
    "Detectando tu ubicación",
    "Detecting your location",
    "Detectando sua localização",
  ],
  "Esto puede tardar unos segundos.": [
    "Esto puede tardar unos segundos.",
    "This may take a few seconds.",
    "Isso pode levar alguns segundos.",
  ],
  "Centrar en mi ubicación": [
    "Centrar en mi ubicación",
    "Center on my location",
    "Centralizar na minha localização",
  ],
  "Detectando ubicación…": [
    "Detectando ubicación…",
    "Detecting location…",
    "Detectando localização…",
  ],
  "Usar mi ubicación actual": [
    "Usar mi ubicación actual",
    "Use my current location",
    "Usar minha localização atual",
  ],
  "Punto configurado": [
    "Punto configurado",
    "Point configured",
    "Ponto configurado",
  ],
  "No se pudieron cargar los archivos.": [
    "No se pudieron cargar los archivos.",
    "Files could not be loaded.",
    "Não foi possível carregar os arquivos.",
  ],
  "No se pudo eliminar el archivo.": [
    "No se pudo eliminar el archivo.",
    "The file could not be deleted.",
    "Não foi possível excluir o arquivo.",
  ],
  "Arrastra el archivo o selecciónalo.": [
    "Arrastra el archivo o selecciónalo.",
    "Drag the file or select it.",
    "Arraste o arquivo ou selecione-o.",
  ],
  "Arrastra los archivos o selecciónalos.": [
    "Arrastra los archivos o selecciónalos.",
    "Drag the files or select them.",
    "Arraste os arquivos ou selecione-os.",
  ],
  "Cargando archivo…": [
    "Cargando archivo…",
    "Uploading file…",
    "Enviando arquivo…",
  ],
  "Archivo cargado": ["Archivo cargado", "File uploaded", "Arquivo enviado"],
  "Reintentar carga de %{p0}": [
    "Reintentar carga de %{p0}",
    "Retry upload for %{p0}",
    "Tentar enviar %{p0} novamente",
  ],
  "Pendiente de subir": [
    "Pendiente de subir",
    "Pending upload",
    "Aguardando envio",
  ],
  "Cargando archivo": [
    "Cargando archivo",
    "Uploading file",
    "Enviando arquivo",
  ],
  "Editar ": ["Editar ", "Edit ", "Editar "],
  "un archivo": ["un archivo", "a file", "um arquivo"],
  archivos: ["archivos", "files", "arquivos"],
  archivo: ["archivo", "file", "arquivo"],
  "Cargando editor…": [
    "Cargando editor…",
    "Loading editor…",
    "Carregando editor…",
  ],
  "Resultados personalizados": [
    "Resultados personalizados",
    "Custom results",
    "Resultados personalizados",
  ],
  "Preparando React…": [
    "Preparando React…",
    "Preparing React…",
    "Preparando React…",
  ],
  "Quitar %{p0}": ["Quitar %{p0}", "Remove %{p0}", "Remover %{p0}"],
  "Pregunta %{p0} de %{p1}": [
    "Pregunta %{p0} de %{p1}",
    "Question %{p0} of %{p1}",
    "Pergunta %{p0} de %{p1}",
  ],
  "Cambiar %{p0}": ["Cambiar %{p0}", "Change %{p0}", "Alterar %{p0}"],
  "%{p0} de %{p1} respuestas completadas. Se guardarán juntas.": [
    "%{p0} de %{p1} respuestas completadas. Se guardarán juntas.",
    "%{p0} of %{p1} answers completed. They will be saved together.",
    "%{p0} de %{p1} respostas concluídas. Serão salvas juntas.",
  ],
  "Abrir en Office": ["Abrir en Office", "Open in Office", "Abrir no Office"],
  "Abrir %{p0} en Office": [
    "Abrir %{p0} en Office",
    "Open %{p0} in Office",
    "Abrir %{p0} no Office",
  ],
  "Campos modificados: %{p0}": [
    "Campos modificados: %{p0}",
    "Changed fields: %{p0}",
    "Campos alterados: %{p0}",
  ],
  "Archivos%{p0}": ["Archivos%{p0}", "Files%{p0}", "Arquivos%{p0}"],
  "Descargar %{p0}": ["Descargar %{p0}", "Download %{p0}", "Baixar %{p0}"],
  "Cambios de versión %{p0}": [
    "Cambios de versión %{p0}",
    "Version %{p0} changes",
    "Alterações da versão %{p0}",
  ],
  "Registros relacionados: %{p0}": [
    "Registros relacionados: %{p0}",
    "Related records: %{p0}",
    "Registros relacionados: %{p0}",
  ],
  "Desvincular %{p0}": [
    "Desvincular %{p0}",
    "Unlink %{p0}",
    "Desvincular %{p0}",
  ],
  "Valor actual: %{p0}": [
    "Valor actual: %{p0}",
    "Current value: %{p0}",
    "Valor atual: %{p0}",
  ],
  "El registro está guardado, pero falta completar la operación. %{p0} Puedes reintentar sin crear otro registro.":
    [
      "El registro está guardado, pero falta completar la operación. %{p0} Puedes reintentar sin crear otro registro.",
      "The record is saved, but the operation is incomplete. %{p0} You can retry without creating another record.",
      "O registro foi salvo, mas a operação está incompleta. %{p0} Você pode tentar novamente sem criar outro registro.",
    ],
  "Nuevo %{p0}": ["Nuevo %{p0}", "New %{p0}", "Novo %{p0}"],
  "Editar %{p0}": ["Editar %{p0}", "Edit %{p0}", "Editar %{p0}"],
  "%{p0} consultas disponibles": [
    "%{p0} consultas disponibles",
    "%{p0} queries available",
    "%{p0} consultas disponíveis",
  ],
  "No hay consultas que coincidan con «%{p0}».": [
    "No hay consultas que coincidan con «%{p0}».",
    "No queries match “%{p0}”.",
    "Nenhuma consulta corresponde a “%{p0}”.",
  ],
  "%{p0}: este tipo de archivo no está permitido.": [
    "%{p0}: este tipo de archivo no está permitido.",
    "%{p0}: this file type is not allowed.",
    "%{p0}: este tipo de arquivo não é permitido.",
  ],
  "%{p0}: supera el tamaño máximo de %{p1}.": [
    "%{p0}: supera el tamaño máximo de %{p1}.",
    "%{p0}: exceeds the maximum size of %{p1}.",
    "%{p0}: excede o tamanho máximo de %{p1}.",
  ],
  "%{p0}: se alcanzó el máximo de archivos.": [
    "%{p0}: se alcanzó el máximo de archivos.",
    "%{p0}: the maximum number of files was reached.",
    "%{p0}: o número máximo de arquivos foi atingido.",
  ],
  "Carga de %{p0}": ["Carga de %{p0}", "Upload of %{p0}", "Envio de %{p0}"],
  "Campo desconocido: %{p0}. Disponibles: %{p1}.": [
    "Campo desconocido: %{p0}. Disponibles: %{p1}.",
    "Unknown field: %{p0}. Available: %{p1}.",
    "Campo desconhecido: %{p0}. Disponíveis: %{p1}.",
  ],
  "Campo desconocido: %{p0}.": [
    "Campo desconocido: %{p0}.",
    "Unknown field: %{p0}.",
    "Campo desconhecido: %{p0}.",
  ],
  "%{p0} seleccionados": [
    "%{p0} seleccionados",
    "%{p0} selected",
    "%{p0} selecionados",
  ],
  "Ayuda sobre %{p0}": [
    "Ayuda sobre %{p0}",
    "Help about %{p0}",
    "Ajuda sobre %{p0}",
  ],
} as const satisfies MessageCatalog;
