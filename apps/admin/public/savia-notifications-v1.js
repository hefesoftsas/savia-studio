// Loaded by the generated Workbox worker. Push data cannot supply display
// text or navigation targets. The authenticated inbox resolves the event.
(() => {
  const messages = {
    es: "Tienes un aviso nuevo. Toca para verlo.",
    en: "You have a new notification. Tap to view it.",
    pt: "Você tem um novo aviso. Toque para vê-lo.",
  };
  const validId = (value) =>
    typeof value === "string" && /^ntf_(?:[a-f0-9]{16}){1,2}$/.test(value);

  self.addEventListener("push", (event) => {
    let payload;
    try {
      payload = event.data?.json();
    } catch {
      // A user-visible subscription must still show a safe fallback.
    }
    const locale =
      payload?.v === 1 && ["es", "en", "pt"].includes(payload.locale)
        ? payload.locale
        : "es";
    const noticeId =
      payload?.v === 1 && validId(payload.noticeId) ? payload.noticeId : null;
    event.waitUntil(
      self.registration.showNotification("Savia", {
        body: messages[locale],
        lang: locale,
        icon: "/savia-icon-192-v6.png",
        badge: "/savia-icon-192-v3.png",
        tag: "savia-notice-" + (noticeId ?? "inbox"),
        data: { noticeId },
      }),
    );
  });

  async function openInbox(noticeId) {
    const target = new URL("/#/notifications", self.location.origin);
    if (validId(noticeId)) target.hash += "?noticeId=" + noticeId;
    const windows = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    // Leave unrelated screens and any unsaved work intact.
    for (const client of windows) {
      const current = new URL(client.url);
      if (
        current.origin !== target.origin ||
        current.pathname !== "/" ||
        !/^#\/notifications(?:\?|$)/.test(current.hash)
      )
        continue;
      try {
        const inbox = await client.navigate(target.href);
        if (inbox) return await inbox.focus();
      } catch {
        // The existing window may have closed in the meantime.
      }
    }
    return self.clients.openWindow(target.href);
  }

  self.addEventListener("notificationclick", (event) => {
    if (!event.notification.tag?.startsWith("savia-notice-")) return;
    event.notification.close();
    event.waitUntil(openInbox(event.notification.data?.noticeId));
  });
})();
