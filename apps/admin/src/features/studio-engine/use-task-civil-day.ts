import { useEffect, useState } from "react";
import { civilDateAt, localTimeZone } from "@savia/studio-shared/civil-date";

/** Refresh the task day at local midnight and after the browser resumes. */
export function useTaskCivilDay(timeZone = localTimeZone()): string {
  const [day, setDay] = useState(() => civilDateAt(new Date(), timeZone));
  useEffect(() => {
    let timer: number;
    const refresh = () => setDay(civilDateAt(new Date(), timeZone));
    const schedule = () => {
      // Align with minute boundaries so the date changes at midnight.
      timer = window.setTimeout(
        () => {
          refresh();
          schedule();
        },
        60_000 - (Date.now() % 60_000),
      );
    };
    refresh();
    schedule();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [timeZone]);
  return day;
}
