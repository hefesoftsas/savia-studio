// DOM entry point for plugins that do not mount a React tree.
// The caller owns the elements, conversation state, permissions and I/O.
export function createChatDOM(document) {
  function node(tag, classes, extra) {
    const element = document.createElement(tag);
    element.className = [classes, extra].filter(Boolean).join(" ");
    return element;
  }
  function panel(label, classes) {
    const root = node("section", "sv-chat", classes);
    root.setAttribute("aria-label", label);
    return root;
  }
  function log(label, classes) {
    const element = node("section", "sv-chat-log", classes);
    element.setAttribute("aria-label", label);
    element.setAttribute("role", "log");
    element.tabIndex = 0;
    return element;
  }
  function message(role, classes) {
    if (role !== "user" && role !== "assistant")
      throw new TypeError("Unknown message role");
    return node("div", "sv-chat-message sv-chat-" + role, classes);
  }
  function composer({
    value = "",
    label,
    placeholder,
    sendLabel,
    describedBy,
    maxLength,
    rows = 1,
    disabled = false,
    sendDisabled = false,
    onSend,
    onChange,
    className,
    buttonClassName,
    tools,
  }) {
    const root = node("div", "sv-chat-composer", className);
    const input = document.createElement("textarea");
    input.value = value;
    input.rows = rows;
    input.disabled = disabled;
    input.placeholder = placeholder ?? "";
    input.setAttribute("aria-label", label);
    if (maxLength !== undefined) input.maxLength = maxLength;
    const actions = node("div", "sv-chat-send");
    const button = node("button", "", buttonClassName);
    button.type = "button";
    button.title = sendLabel;
    button.textContent = sendLabel;
    button.setAttribute("aria-label", sendLabel);
    if (describedBy) {
      input.setAttribute("aria-describedby", describedBy);
      button.setAttribute("aria-describedby", describedBy);
    }
    button.disabled = disabled || sendDisabled;
    let pending = false;
    async function send() {
      if (
        pending ||
        input.disabled ||
        button.disabled ||
        !input.value.trim() ||
        (maxLength !== undefined && input.value.length > maxLength)
      )
        return;
      pending = true;
      try {
        await onSend(input.value.trim());
      } finally {
        pending = false;
      }
    }
    input.addEventListener("input", () => onChange(input.value));
    input.addEventListener("keydown", (event) => {
      if (
        event.key !== "Enter" ||
        document.defaultView?.matchMedia?.(
          "(max-width: 767px), (pointer: coarse) and (orientation: landscape) and (max-width: 1023px) and (max-height: 500px)",
        ).matches ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      if (!event.repeat) void send();
    });
    button.addEventListener("click", () => void send());
    actions.append(button);
    root.append(input);
    if (tools) root.append(tools);
    root.append(actions);
    return { root, input, button };
  }
  return { panel, log, message, composer };
}
