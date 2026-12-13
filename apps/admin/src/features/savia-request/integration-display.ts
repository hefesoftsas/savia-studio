export const labels: Record<string, string> = {
  failed: "Fallido",
  blocked: "Bloqueado",
  cancelled: "Cancelado",
  completed: "Completado",
  queued: "En cola",
  waiting: "En espera",
  running: "En curso",
  success: "Correcto",
};
export const date = (stamp: string) =>
  !stamp
    ? "—"
    : new Date(
        stamp.includes("T") ? stamp : stamp.replace(" ", "T") + "Z",
      ).toLocaleString("es-CO");
