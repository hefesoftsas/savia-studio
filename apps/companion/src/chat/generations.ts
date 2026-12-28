import { useEffect, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import { addAnswers, type Answer, type Thread } from "./conversation";
import type { Plan } from "./delivery";
import type { ChatHistory } from "./history";
import { startAnswer, type LiveAnswer } from "./transport";

export type Activity = {
  prompt: string;
  replies: LiveAnswer[];
  stopping: boolean;
  cancelFailed: boolean;
  omitted: number;
};

// Generation is keyed by conversation, independently of which view is open.
// A switch, edit in another thread, or a late reply cannot redirect a result.
export function useGenerations(
  setLibrary: ChatHistory["setLibrary"],
  onWorking: (working: boolean) => void,
  compareResults: (id: string, prompt: string) => void,
  report: (answer: Answer) => void,
) {
  const [activities, setActivities] = useState<Record<string, Activity>>({});
  const jobs = useRef(new Map<string, ReturnType<typeof startAnswer>[]>());
  const working = Object.keys(activities).length > 0;
  useEffect(() => {
    onWorking(working);
  }, [working, onWorking]);
  useEffect(
    () => () => {
      for (const requests of jobs.current.values())
        for (const request of requests) void request.cancel().catch(() => {});
      jobs.current.clear();
    },
    [],
  );

  function update(id: string, change: (current: Activity) => Activity) {
    setActivities((all) => (all[id] ? { ...all, [id]: change(all[id]) } : all));
  }

  function generate(
    thread: Thread,
    prompt: string,
    plan: Plan,
  ): MessageKey | undefined {
    const { id } = thread;
    if (jobs.current.has(id)) return "chatSending";
    const notify = (reply: LiveAnswer) =>
      update(id, (item) => ({
        ...item,
        replies: item.replies.map((r) => (r.id === reply.id ? reply : r)),
      }));
    const requests = plan.deliveries.map(({ model, input, choice }) =>
      startAnswer(
        thread.id,
        prompt,
        model,
        input,
        notify,
        choice.training,
        plan.agent,
        choice,
      ),
    );
    jobs.current.set(id, requests);
    setActivities((all) => ({
      ...all,
      [id]: {
        prompt,
        replies: requests.map((r) => r.initial),
        stopping: false,
        cancelFailed: false,
        omitted: requests[0].omitted,
      },
    }));
    void Promise.all(
      requests.map(async (r) => {
        const result = await r.result;
        if (result.issue) report(result);
        notify({ ...r.initial, text: result.text, run: result.run, result });
        return result;
      }),
    ).then((answers) => {
      if (jobs.current.get(id) !== requests) return;
      jobs.current.delete(id);
      setLibrary((previous) => ({
        ...previous,
        threads: previous.threads.map((value) =>
          value.id === id ? addAnswers(value, answers) : value,
        ),
      }));
      if (answers.length === 2) compareResults(id, prompt);
      setActivities((all) => {
        const next = { ...all };
        delete next[id];
        return next;
      });
    });
  }

  async function stop(id: string) {
    const requests = jobs.current.get(id);
    if (!requests) return;
    update(id, (current) => ({
      ...current,
      stopping: true,
      cancelFailed: false,
    }));
    try {
      await Promise.all(requests.map((r) => r.cancel()));
    } catch {
      if (jobs.current.get(id) === requests)
        update(id, (current) => ({
          ...current,
          stopping: false,
          cancelFailed: true,
        }));
    }
  }

  return { activities, generate, stop };
}
