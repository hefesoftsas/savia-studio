import * as React from "react";
import { useCallback, useEffect } from "react";
import type { ToasterProps } from "sonner";
import { useNotificationRuntime } from "./notification-runtime";
import { useTheme } from "@/components/admin/use-theme";
import {
  CloseNotificationContext,
  useNotificationContext,
  useTakeUndoableMutation,
  useTranslate,
} from "ra-core";

/**
 * Displays notifications triggered with the useNotify hook.
 *
 * Supports different notification types (info, success, warning, error) and undoable mutations.
 * Automatically adapts to the current theme (light/dark).
 *
 * @see {@link https://marmelab.com/shadcn-admin-kit/docs/notification Notification documentation}
 * @see {@link https://marmelab.com/ra-core/usenotify/ useNotify hook}
 *
 * @example
 * // Trigger a notification
 * import { useNotify } from 'ra-core';
 *
 * const NotifyButton = () => {
 *   const notify = useNotify();
 *   const handleClick = () => {
 *     notify('Comment approved', { type: 'success' });
 *   };
 *   return <button onClick={handleClick}>Notify</button>;
 * };
 */
export const Notification = (props: ToasterProps) => {
  const translate = useTranslate();
  const { notifications, takeNotification } = useNotificationContext();
  const takeMutation = useTakeUndoableMutation();
  const { theme } = useTheme();
  const runtime = useNotificationRuntime();
  const [failed, setFailed] = React.useState(false);
  const pending = notifications[0];
  useEffect(() => {
    if (runtime || !pending?.notificationOptions?.undoable) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pending, runtime]);

  useEffect(() => {
    if (runtime || !pending || failed) return;
    let active = true;
    void import("./toast").catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [runtime, pending, failed]);

  useEffect(() => {
    if (runtime && notifications.length) {
      const notification = takeNotification();
      if (notification) {
        const { message, type = "info", notificationOptions } = notification;
        const { messageArgs, undoable, autoHideDuration } =
          notificationOptions || {};

        const beforeunload = (e: BeforeUnloadEvent) => {
          e.preventDefault();
          const confirmationMessage = "";
          e.returnValue = confirmationMessage;
          return confirmationMessage;
        };

        if (undoable) {
          window.addEventListener("beforeunload", beforeunload);
        }

        const mutation = takeMutation();

        const handleExited = () => {
          if (undoable) {
            if (mutation) {
              mutation({ isUndo: false });
            }
            window.removeEventListener("beforeunload", beforeunload);
          }
        };

        const handleUndo = () => {
          if (mutation) {
            mutation({ isUndo: true });
          }
          window.removeEventListener("beforeunload", beforeunload);
        };

        const finalMessage = message
          ? typeof message === "string"
            ? translate(message, messageArgs)
            : React.isValidElement(message)
              ? message
              : undefined
          : undefined;

        const duration =
          autoHideDuration === null ? Infinity : autoHideDuration;

        runtime.toast[type](finalMessage, {
          duration,
          action: undoable
            ? {
                label: translate("ra.action.undo"),
                onClick: handleUndo,
              }
            : undefined,
          onDismiss: handleExited,
          onAutoClose: handleExited,
        });
      }
    }
  }, [runtime, notifications, takeMutation, takeNotification, translate]);

  const handleRequestClose = useCallback(() => {
    // Dismiss all toasts
    runtime?.toast.dismiss();
  }, [runtime]);

  // The pending action is usable even if the renderer cannot load. Only
  // dequeue it on an explicit choice or when the renderer is ready.
  if (!runtime) {
    if (!pending) return null;
    const { message, notificationOptions } = pending;
    const finish = (isUndo: boolean) => {
      if (!takeNotification()) return;
      const mutation = takeMutation();
      if (notificationOptions?.undoable) mutation?.({ isUndo });
    };
    return (
      <div
        role="alert"
        className="fixed bottom-4 max-md:bottom-[calc(4.75rem+env(safe-area-inset-bottom))] inset-x-4 z-50 mx-auto w-fit rounded-md border bg-popover p-3 text-popover-foreground shadow-md"
      >
        {typeof message === "string"
          ? translate(message, notificationOptions?.messageArgs)
          : React.isValidElement(message)
            ? message
            : null}
        {notificationOptions?.undoable && (
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => finish(true)}
          >
            {translate("ra.action.undo")}
          </button>
        )}
        {failed && (
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => finish(false)}
          >
            {translate("ra.action.close")}
          </button>
        )}
        {failed && (
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => setFailed(false)}
          >
            {translate("savia.errors.retry")}
          </button>
        )}
      </div>
    );
  }
  const { Toaster } = runtime;

  return (
    <CloseNotificationContext.Provider value={handleRequestClose}>
      <Toaster
        richColors
        theme={theme}
        closeButton
        position="bottom-center"
        {...props}
      />
    </CloseNotificationContext.Provider>
  );
};
