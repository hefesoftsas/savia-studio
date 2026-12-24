// This demo uses the configured connector and displays its redacted response.
const messages = {
  title: ["Eco HTTP", "HTTP echo", "Eco HTTP"],
  ready: [
    "Envía un mensaje de prueba para comprobar la conexión.",
    "Send a test message to check the connection.",
    "Envie uma mensagem de teste para verificar a conexão.",
  ],
  test: ["Probar conexión", "Test connection", "Testar conexão"],
  sending: ["Enviando…", "Sending…", "Enviando…"],
  setup: [
    "Primero configura la conexión de prueba.",
    "Set up the demo connection first.",
    "Configure a conexão de teste primeiro.",
  ],
  success: ["Respuesta recibida.", "Response received.", "Resposta recebida."],
  failed: [
    "No se pudo conectar. Vuelve a intentarlo.",
    "Could not connect. Please try again.",
    "Não foi possível conectar. Tente novamente.",
  ],
  response: ["Ver respuesta", "View response", "Ver resposta"],
};

export async function render(el, savia) {
  const t = (key) => savia.i18n?.translate?.(messages, key) ?? messages[key][0];
  const style = document.createElement("style");
  style.textContent = `
    .echo-demo { display:grid; gap:1rem; max-width:34rem; margin-inline:auto; }
    .echo-demo :is(h2,p,pre) { margin:0; }
    .echo-demo button { justify-self:start; min-height:44px; border:0; border-radius:var(--radius,.5rem);
      padding:.75rem 1rem; background:var(--primary,#0f766e);
      color:var(--primary-foreground,white); cursor:pointer; font:inherit; font-weight:600; }
    .echo-demo button:disabled { cursor:progress; opacity:.65; }
    .echo-demo summary { cursor:pointer; line-height:1.5; padding-block:.75rem; }
    .echo-demo pre { white-space:pre-wrap; overflow-wrap:anywhere; font-size:.875rem;
      padding:1rem; background:var(--muted,#f5f5f5); border-radius:var(--radius,.5rem); }
    @media (max-width:767px) { .echo-demo button { width:100%; } }
  `;
  const content = document.createElement("section");
  content.className = "echo-demo";
  const title = document.createElement("h2");
  title.textContent = t("title");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = t("ready");
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = t("test");
  const details = document.createElement("details");
  details.hidden = true;
  const summary = document.createElement("summary");
  summary.textContent = t("response");
  const out = document.createElement("pre");
  details.append(summary, out);
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = t("sending");
    details.hidden = true;
    out.textContent = "";
    try {
      const connections = await savia.connections.list();
      const first = connections[0];
      if (!first) {
        status.textContent = t("setup");
        return;
      }
      const result = await savia.actions.execute("eco", {
        connectionId: first.connectionId,
        input: { mensaje: "hola" },
      });
      out.textContent = JSON.stringify(result.output, null, 2);
      details.hidden = false;
      details.open = true;
      status.textContent = t("success");
    } catch (error) {
      status.textContent = savia.i18n?.error?.(error) || t("failed");
    } finally {
      button.disabled = false;
    }
  });
  content.append(title, status, button, details);
  el.replaceChildren(style, content);
}
