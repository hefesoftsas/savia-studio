import { Channel } from "@tauri-apps/api/core";
import { useEffect, useReducer, useRef, useState } from "react";
import { native } from "../client";
import {
  availability,
  folderSchema,
  fresh,
  issue,
  notification,
  reduce,
  selectionValid,
  type Engine,
  type Folder,
  type Notice,
  type Selection,
} from "./direct-state";
import type { DirectKey } from "./direct-messages";

export type Indicator = "idle" | "busy" | "waiting";

export function useDirectSession(onIndicator: (value: Indicator) => void) {
  const [session, dispatch] = useReducer(reduce, undefined, fresh);
  const [engine, chooseEngine] = useState<Engine>("codex");
  const [folder, setFolder] = useState<Folder>();
  const [trusted, setTrusted] = useState(false);
  const [available, setAvailable] = useState<Record<Engine, boolean>>();
  const [error, setError] = useState<DirectKey>();
  const [picking, setPicking] = useState(false);
  const [answering, setAnswering] = useState<string>();
  const [draft, write] = useState("");
  const current = useRef<string | undefined>(undefined);
  const sending = useRef(false);
  const checking = useRef(0);

  const refresh = () => {
    const request = ++checking.current;
    setError(undefined);
    void native<unknown>("desktop_agent_status")
      .then((data) => {
        if (checking.current !== request) return;
        const result = availability.parse(data);
        setAvailable(result);
        if (!result.codex && result.opencode) chooseEngine("opencode");
        setTrusted(false);
      })
      .catch(() => {
        if (request === checking.current) setError("unavailable");
      });
  };

  useEffect(() => {
    refresh();
    return () => {
      ++checking.current;
      const sessionId = current.current;
      current.current = undefined;
      if (sessionId)
        void native("desktop_agent_close", { sessionId }).catch(() => {});
    };
  }, []);
  const busy =
    session.phase === "running" ||
    session.phase === "connecting" ||
    session.phase === "stopping";
  const waiting = session.requests[0];
  useEffect(
    () => onIndicator(waiting ? "waiting" : busy ? "busy" : "idle"),
    [onIndicator, waiting, busy],
  );

  function changeEngine(next: Engine) {
    setError(undefined);
    setTrusted(false);
    chooseEngine(next);
  }

  async function pick(temporary: boolean) {
    if (picking) return;
    setPicking(true);
    setError(undefined);
    try {
      const result = folderSchema
        .nullable()
        .parse(await native("desktop_agent_folder", { temporary }));
      if (result) {
        setFolder(result);
        setTrusted(false);
      }
    } catch (err) {
      setError(issue(err));
    } finally {
      setPicking(false);
    }
  }

  function connect() {
    if (
      current.current ||
      !available?.[engine] ||
      !folder ||
      !trusted ||
      picking
    )
      return;
    setError(undefined);
    setTrusted(false);
    const connection = crypto.randomUUID();
    current.current = connection;
    dispatch({ type: "connect", connection });
    const deliver = (notice: Notice) => {
      if (current.current !== connection) return;
      if (notice.type === "closed") current.current = undefined;
      dispatch({ type: "event", connection, notice, now: Date.now() });
    };
    const events = new Channel<unknown>((value) => {
      if (current.current !== connection) return;
      const result = notification.safeParse(value);
      if (result.success) deliver(result.data);
      else {
        deliver({ type: "closed", reason: "protocol" });
        void native("desktop_agent_close", { sessionId: connection }).catch(
          () => {},
        );
      }
    });
    void native("desktop_agent_connect", {
      engine,
      folderKey: folder.key,
      sessionId: connection,
      trusted,
      onEvent: events,
    }).catch((err) => deliver({ type: "closed", reason: issue(err) }));
  }

  function select(change: Partial<Selection>) {
    setError(undefined);
    dispatch({ type: "select", change });
  }

  function submit() {
    const connection = current.current;
    const text = draft.trim();
    if (
      !connection ||
      !text ||
      sending.current ||
      waiting ||
      session.phase !== "ready" ||
      !selectionValid(session.catalog, session.selected)
    )
      return;
    if (new TextEncoder().encode(text).length > 96 * 1024) {
      setError("limit");
      return;
    }
    setError(undefined);
    sending.current = true;
    dispatch({ type: "send", text, now: Date.now() });
    write("");
    void native("desktop_agent_prompt", {
      sessionId: connection,
      prompt: { ...session.selected, text },
    })
      .catch((err) => {
        if (current.current !== connection) return;
        write((old) => old || text);
        const reason = issue(err);
        dispatch({
          type: "event",
          connection,
          notice: { type: reason === "closed" ? "closed" : "failed", reason },
          now: Date.now(),
        });
        if (reason === "closed") current.current = undefined;
      })
      .finally(() => {
        sending.current = false;
      });
  }

  async function decide(key: string, allow: boolean) {
    const sessionId = current.current;
    if (!sessionId || answering || waiting?.key !== key) return;
    setAnswering(key);
    setError(undefined);
    try {
      await native("desktop_agent_decide", { sessionId, key, allow });
    } catch (err) {
      if (current.current === sessionId) setError(issue(err));
    } finally {
      setAnswering(undefined);
    }
  }

  function disconnect() {
    const connection = current.current;
    if (!connection || session.phase === "stopping") return;
    dispatch({ type: "stopping" });
    setError(undefined);
    const finish = () => {
      if (current.current !== connection) return;
      current.current = undefined;
      dispatch({
        type: "event",
        connection,
        notice: { type: "closed", reason: busy ? "stopped" : "closed" },
        now: Date.now(),
      });
    };
    // Closing an idle session joins the private host. Active cancellation
    // uses the interrupt path and waits for its terminal event.
    void native(busy ? "desktop_agent_stop" : "desktop_agent_close", {
      sessionId: connection,
    })
      .then(() => {
        if (!busy) finish();
      })
      .catch(() => {
        void native("desktop_agent_close", { sessionId: connection })
          .catch(() => {})
          .finally(finish);
      });
  }

  function reset() {
    if (current.current) return;
    setTrusted(false);
    setError(undefined);
    write("");
    dispatch({ type: "reset" });
    refresh();
  }

  return {
    session,
    engine,
    changeEngine,
    folder,
    pick,
    picking,
    trusted,
    setTrusted,
    available,
    refresh,
    error,
    connect,
    draft,
    write,
    select,
    submit,
    waiting,
    decide,
    answering,
    disconnect,
    reset,
    busy,
  };
}
export type DirectSession = ReturnType<typeof useDirectSession>;
