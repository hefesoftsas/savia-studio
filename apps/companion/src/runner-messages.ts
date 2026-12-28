import type { Locale } from "./i18n";

export const runnerMessages = {
  "Runner welcome": {
    es: "Conecta tu agente",
    en: "Connect your agent",
    pt: "Conecte seu agente",
  },
  "Runner key guidance": {
    es: "Crea una clave de Runner en Conexiones de Savia. La grabadora usa una clave distinta.",
    en: "Create a Runner key in Savia Connections. The recorder uses a separate key.",
    pt: "Crie uma chave do Runner em Conexões do Savia. O gravador usa outra chave.",
  },
  "Runner open connections": {
    es: "Obtener clave",
    en: "Get a key",
    pt: "Obter chave",
  },
  "Runner link failed": {
    es: "No se pudo abrir Savia. Revisa la dirección del servidor.",
    en: "Could not open Savia. Check the server address.",
    pt: "Não foi possível abrir o Savia. Verifique o endereço do servidor.",
  },
  "Runner provider disclosure": {
    es: "OpenCode Go procesa las tareas de IA.",
    en: "OpenCode Go processes AI tasks.",
    pt: "O OpenCode Go processa as tarefas de IA.",
  },
  "Runner audio capability": {
    es: "Muse no anuncia soporte de audio. Gemini 4 Argon admite WAV. El consumo varía según el modelo.",
    en: "Muse does not list audio support. Gemini 4 Argon accepts WAV. Usage varies by model.",
    pt: "O Muse não informa suporte a áudio. O Gemini 4 Argon aceita WAV. O consumo varia conforme o modelo.",
  },
  "Runner audio help": {
    es: "Compatibilidad de audio",
    en: "Audio compatibility",
    pt: "Compatibilidade de áudio",
  },
  "Runner disconnect": {
    es: "Desconectar",
    en: "Disconnect",
    pt: "Desconectar",
  },
  "Runner profile guidance": {
    es: "Configura la clave de API de opencode-go en el perfil local de OpenCode. Al volver a Companion, se revisará el acceso. Aquí solo debes pegar la clave de Savia.",
    en: "Set up the opencode-go API key in your local OpenCode profile. Companion checks again when you return. Enter only the Savia key here.",
    pt: "Configure a chave de API do opencode-go no perfil local do OpenCode. O Companion verifica o acesso quando você volta. Cole aqui apenas a chave do Savia.",
  },
  "Runner confirmed later": {
    es: "Savia confirmó la entrega en la siguiente actualización.",
    en: "Savia confirmed delivery on a later refresh.",
    pt: "O Savia confirmou a entrega em uma atualização posterior.",
  },
  "Runner offline": { es: "Sin conexión", en: "Offline", pt: "Sem conexão" },
  "Runner offline history": {
    es: "El historial de Savia se actualizará al volver la conexión.",
    en: "Savia history will refresh when you reconnect.",
    pt: "O histórico do Savia será atualizado quando a conexão voltar.",
  },
  "Runner composing": {
    es: "Preparando respuesta",
    en: "Preparing a reply",
    pt: "Preparando resposta",
  },
  "Runner analyzing image": {
    es: "Analizando imagen",
    en: "Analyzing image",
    pt: "Analisando imagem",
  },
  "Runner analyzing document": {
    es: "Leyendo documento",
    en: "Reading document",
    pt: "Lendo documento",
  },
  "Runner transcribing": {
    es: "Transcribiendo audio",
    en: "Transcribing audio",
    pt: "Transcrevendo áudio",
  },
  "Runner requested records": {
    es: "Pidió consultar registros",
    en: "Requested a record lookup",
    pt: "Solicitou uma consulta de registros",
  },
  "Runner requested files": {
    es: "Pidió consultar archivos",
    en: "Requested a file lookup",
    pt: "Solicitou uma consulta de arquivos",
  },
  "Runner requested messages": {
    es: "Pidió buscar mensajes",
    en: "Requested a message search",
    pt: "Solicitou uma busca de mensagens",
  },
  "Runner requested calendar": {
    es: "Pidió consultar el calendario",
    en: "Requested a calendar lookup",
    pt: "Solicitou uma consulta à agenda",
  },
  "Runner requested visualization": {
    es: "Pidió preparar un gráfico",
    en: "Requested a visualization",
    pt: "Solicitou um gráfico",
  },
  "Runner requested draft": {
    es: "Pidió actualizar un borrador",
    en: "Requested a draft update",
    pt: "Solicitou a atualização de um rascunho",
  },
  "Runner requested preparation": {
    es: "Pidió preparar una acción",
    en: "Requested action preparation",
    pt: "Solicitou a preparação de uma ação",
  },
  "Runner requested change": {
    es: "Pidió modificar registros",
    en: "Requested a record change",
    pt: "Solicitou uma alteração de registros",
  },
  "Runner tool request": {
    es: "Se solicitó una herramienta a Savia",
    en: "Requested a tool from Savia",
    pt: "Uma ferramenta foi solicitada ao Savia",
  },
  "Runner key placeholder": {
    es: "Pega tu clave de Runner",
    en: "Paste your Runner key",
    pt: "Cole a chave do Runner",
  },
  "Runner connecting": {
    es: "Conectando…",
    en: "Connecting…",
    pt: "Conectando…",
  },
  "Runner launch settings": {
    es: "Inicio y conexión",
    en: "Startup and connection",
    pt: "Inicialização e conexão",
  },
  "Runner request renewal": {
    es: "Solicitar renovación automática",
    en: "Request automatic renewal",
    pt: "Solicitar renovação automática",
  },
  "Runner renewal pending": {
    es: "En Conexiones de Savia, comprueba que el código coincide y aprueba la renovación antes de que pasen 15 minutos.",
    en: "In Savia Connections, check that the code matches and approve renewal within 15 minutes.",
    pt: "Em Conexões do Savia, confira se o código coincide e aprove a renovação em até 15 minutos.",
  },
  "Runner renewal enabled": {
    es: "Renovación automática activada",
    en: "Automatic renewal enabled",
    pt: "Renovação automática ativada",
  },
  "Runner renewal timing": {
    es: "Con el Runner en marcha, la clave se renueva durante los 7 días previos al vencimiento.",
    en: "While Runner is running, the key renews in the 7 days before it expires.",
    pt: "Com o Runner em execução, a chave é renovada nos 7 dias anteriores ao vencimento.",
  },
  "Runner renewal mismatch": {
    es: "La renovación está asociada a otro dispositivo. Revísala en Conexiones de Savia.",
    en: "Renewal is linked to another device. Review it in Savia Connections.",
    pt: "A renovação está associada a outro dispositivo. Confira em Conexões do Savia.",
  },
  "Runner renewal request failed": {
    es: "No se pudo confirmar la solicitud. Comprueba la conexión y vuelve a intentarlo.",
    en: "Could not confirm the request. Check your connection and try again.",
    pt: "Não foi possível confirmar a solicitação. Verifique a conexão e tente novamente.",
  },
  "Runner renewal retry": {
    es: "No se pudo confirmar la renovación. El Runner volverá a intentarlo cuando esté conectado.",
    en: "Renewal could not be confirmed. Runner will retry while connected.",
    pt: "Não foi possível confirmar a renovação. O Runner tentará novamente quando estiver conectado.",
  },
  "Runner manage renewal": {
    es: "Abrir Conexiones",
    en: "Open Connections",
    pt: "Abrir Conexões",
  },
  "Runner waiting": {
    es: "Esperando tareas",
    en: "Waiting for tasks",
    pt: "Aguardando tarefas",
  },
  "Runner ready": {
    es: "Listo para empezar",
    en: "Ready to start",
    pt: "Tudo pronto",
  },
  "Runner paused hint": {
    es: "Inicia el Runner para recibir tareas de Savia.",
    en: "Start the Runner to receive tasks from Savia.",
    pt: "Inicie o Runner para receber tarefas do Savia.",
  },
  "Runner listening": {
    es: "El agente busca tareas en Savia.",
    en: "The agent is checking Savia for tasks.",
    pt: "O agente está buscando tarefas no Savia.",
  },
  "Runner last check": {
    es: "Última consulta",
    en: "Last checked",
    pt: "Última consulta",
  },
  "Runner finishing": {
    es: "Terminando la tarea",
    en: "Finishing the task",
    pt: "Concluindo a tarefa",
  },
  "Runner stopping": { es: "Deteniendo…", en: "Stopping…", pt: "Parando…" },
  "Runner no new work": {
    es: "El agente terminará lo que ya recibió.",
    en: "The agent will finish any work already claimed.",
    pt: "O agente terminará as tarefas que já recebeu.",
  },
  "Runner retry notice": {
    es: "El agente volverá a conectarse automáticamente.",
    en: "The agent will reconnect automatically.",
    pt: "O agente vai se reconectar automaticamente.",
  },
  "Runner change hint": {
    es: "Detén el Runner para cambiar de conexión.",
    en: "Stop the Runner to change the connection.",
    pt: "Pare o Runner para alterar a conexão.",
  },
  "Runner models": { es: "Modelos", en: "Models", pt: "Modelos" },
  "Runner agent model": { es: "Agente", en: "Agent", pt: "Agente" },
  "Runner audio model": {
    es: "Transcripción",
    en: "Transcription",
    pt: "Transcrição",
  },
  "Runner models help": {
    es: "El agente usa el primer modelo para chats, imágenes y documentos. El segundo se usa para transcribir audio. Cada modelo tiene sus propias condiciones de uso en OpenCode Go.",
    en: "The agent uses the first model for chat, images and documents. The second transcribes audio. Each model has its own usage terms in OpenCode Go.",
    pt: "O agente usa o primeiro modelo para conversas, imagens e documentos. O segundo transcreve áudio. Cada modelo tem condições de uso próprias no OpenCode Go.",
  },
  "Runner models saved": {
    es: "Los modelos se guardan con la clave de este servidor.",
    en: "Models are saved with the key for this server.",
    pt: "Os modelos são salvos com a chave deste servidor.",
  },
  "Runner models session": {
    es: "La selección dura hasta que te desconectes.",
    en: "Your selection lasts until you disconnect.",
    pt: "Sua seleção vale até você se desconectar.",
  },
  "Runner models next": {
    es: "Los cambios se aplican a la próxima tarea.",
    en: "Changes apply to the next task.",
    pt: "As alterações valem para a próxima tarefa.",
  },
  "Runner saving models": {
    es: "Guardando modelos…",
    en: "Saving models…",
    pt: "Salvando modelos…",
  },
  "Runner model save failed": {
    es: "No se pudo guardar el cambio en el llavero. Se mantienen los modelos anteriores.",
    en: "Could not save the change to the keychain. Your previous models are still selected.",
    pt: "Não foi possível salvar a alteração no chaveiro. Os modelos anteriores continuam selecionados.",
  },
  "Runner missing credentials": {
    es: "Conecta OpenCode Go en este equipo para usar la IA. Puedes ejecutar diagnósticos mientras tanto.",
    en: "Connect OpenCode Go on this device to use AI. You can still run diagnostics.",
    pt: "Conecte o OpenCode Go neste dispositivo para usar a IA. Você ainda pode executar diagnósticos.",
  },
  "Runner model rejected": {
    es: "OpenCode Go rechazó la solicitud. Revisa el acceso al modelo y los límites de tu cuenta.",
    en: "OpenCode Go rejected the request. Check model access and account limits.",
    pt: "O OpenCode Go recusou a solicitação. Verifique o acesso ao modelo e os limites da conta.",
  },
  "Runner inference failed": {
    es: "No se pudo obtener una respuesta del modelo. Revisa el uso en OpenCode Go antes de repetir la tarea.",
    en: "Could not get a model response. Check usage in OpenCode Go before repeating the task.",
    pt: "Não foi possível obter uma resposta do modelo. Confira o uso no OpenCode Go antes de repetir a tarefa.",
  },
  "Runner model audio notice": {
    es: "El catálogo de OpenCode Go no indica compatibilidad de Muse con audio. Si falla la transcripción, revisa el modelo de audio.",
    en: "OpenCode Go does not list audio support for Muse. If transcription fails, check your audio model.",
    pt: "O OpenCode Go não indica suporte a áudio no Muse. Se a transcrição falhar, verifique o modelo de áudio.",
  },
  "Runner activity": {
    es: "Actividad del agente",
    en: "Agent activity",
    pt: "Atividade do agente",
  },
  "Runner activity empty": {
    es: "Aquí verás cada tarea y los pasos del agente. Prueba la conexión con un diagnóstico.",
    en: "Each task and its steps will appear here. Try a diagnostic to check the connection.",
    pt: "Aqui você verá cada tarefa e as etapas do agente. Teste a conexão com um diagnóstico.",
  },
  "Runner activity privacy": {
    es: "Los pasos de las últimas 10 tareas se conservan en memoria hasta que te desconectes o cierres la app. No incluyen mensajes ni archivos.",
    en: "Steps for the last 10 tasks stay in memory until you disconnect or close the app. They exclude messages and files.",
    pt: "As etapas das últimas 10 tarefas ficam na memória até você se desconectar ou fechar o app. Elas não incluem mensagens nem arquivos.",
  },
  "Runner Office job": {
    es: "Documento de Office",
    en: "Office document",
    pt: "Documento do Office",
  },
  "Runner other job": {
    es: "Tarea de Savia",
    en: "Savia task",
    pt: "Tarefa do Savia",
  },
  "Runner claimed": {
    es: "Tarea recibida",
    en: "Task received",
    pt: "Tarefa recebida",
  },
  "Runner preparing": {
    es: "Preparando la tarea",
    en: "Preparing the task",
    pt: "Preparando a tarefa",
  },
  "Runner fetching": {
    es: "Descargando el archivo",
    en: "Downloading file",
    pt: "Baixando o arquivo",
  },
  "Runner uploading": {
    es: "Subiendo el archivo",
    en: "Uploading file",
    pt: "Enviando o arquivo",
  },
  "Runner using model": { es: "Consultando a", en: "Using", pt: "Consultando" },
  "Runner tool requests": {
    es: "Herramientas solicitadas a Savia",
    en: "Tools requested from Savia",
    pt: "Ferramentas solicitadas ao Savia",
  },
  "Runner delivered": {
    es: "Savia recibió el resultado",
    en: "Savia received the result",
    pt: "O Savia recebeu o resultado",
  },
  "Runner unconfirmed": {
    es: "Sin confirmar",
    en: "Unconfirmed",
    pt: "Sem confirmação",
  },
  "Runner unconfirmed hint": {
    es: "No se pudo confirmar la entrega. Comprueba el resultado en Savia antes de repetir la tarea.",
    en: "Delivery could not be confirmed. Check the result in Savia before repeating this task.",
    pt: "Não foi possível confirmar a entrega. Verifique o resultado no Savia antes de repetir a tarefa.",
  },
  "Runner show more": {
    es: "Ver más tareas",
    en: "Show more tasks",
    pt: "Ver mais tarefas",
  },
  "Runner show less": { es: "Ver menos", en: "Show less", pt: "Ver menos" },
  "Runner activity live": {
    es: "El agente está trabajando",
    en: "The agent is working",
    pt: "O agente está trabalhando",
  },
} as const satisfies Record<string, Record<Locale, string>>;
