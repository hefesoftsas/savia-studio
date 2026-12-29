import type { settingsMessages } from "@/i18n/locales/settings";
import { isOfflineError } from "@/offline/offline-error";

type ApiErrorLike = {
  code?: string;
  status?: number;
  stage?: string;
};

export function asApiErrorLike(error: unknown): ApiErrorLike {
  if (typeof error !== "object" || error === null) return {};
  const candidate = error as Record<string, unknown>;
  const envelope = candidate.body ?? candidate.details;
  const nested =
    typeof envelope === "object" && envelope !== null
      ? (envelope as Record<string, unknown>).error
      : undefined;
  const nestedRecord =
    typeof nested === "object" && nested !== null
      ? (nested as Record<string, unknown>)
      : undefined;
  const code =
    (typeof candidate.code === "string" && candidate.code) ||
    (nestedRecord && typeof nestedRecord.code === "string"
      ? (nestedRecord.code as string)
      : undefined);
  const status =
    typeof candidate.status === "number" ? candidate.status : undefined;
  const stage =
    typeof nestedRecord?.stage === "string" ? nestedRecord.stage : undefined;
  return { code, status, stage };
}

export function deleteUserErrorMessage(
  error: unknown,
): keyof typeof settingsMessages {
  const { code, status, stage } = asApiErrorLike(error);
  if (code === "IDENTITY_DELETION_PENDING") {
    if (stage === "personal-connections")
      return "Falta desconectar integraciones personales. La cuenta está desactivada. Reintenta desde Inactivos.";
    if (stage === "principal")
      return "Falta eliminar los datos del usuario en Savia. La cuenta está desactivada. Reintenta desde Inactivos.";
    if (stage === "auth")
      return "Falta confirmar la eliminación de la cuenta de acceso. Reintenta desde Inactivos.";
    return "La eliminación quedó pendiente. Puedes reintentar desde la ficha del usuario o desde Inactivos.";
  }
  if (isOfflineError(error)) {
    return "Sin conexión o servicio no disponible. Inténtalo de nuevo.";
  }
  if (code === "IDENTITY_SHARED_REFERENCES") {
    return "Hay registros compartidos vinculados a este usuario. No se puede eliminar.";
  }
  if (code === "LAST_ACTIVE_MEMBER") {
    return "No se puede eliminar: el tenant debe conservar al menos un usuario activo.";
  }
  if (code === "AUTHORIZATION_FORBIDDEN") {
    return "No tienes permiso para eliminar este usuario (no puedes eliminarte a ti mismo).";
  }
  if (
    code === "VALIDATION_ERROR" ||
    code === "LAST_ACTIVE_PLATFORM_ADMINISTRATOR"
  ) {
    return "No se puede eliminar al último administrador de plataforma activo.";
  }
  if (code === "NOT_FOUND" || status === 404) {
    return "El usuario ya no existe. Actualiza la lista.";
  }
  if (status === 403) {
    return "No tienes permiso para eliminar usuarios.";
  }
  return "No fue posible eliminar el usuario.";
}
