import { useContext } from "react";
import { Button } from "@/components/ui/button";
import { RecordRecovery } from "@/features/studio-engine/runtime";

export function RecordSyncRetry({
  collection,
  id,
  notice,
  failedNotice,
  label,
}: {
  collection: string;
  id: string;
  notice: string;
  failedNotice: string;
  label: string;
}) {
  const recovery = useContext(RecordRecovery);
  if (!recovery) return null;
  const problem = recovery.problems.find(
    (op) => op.collection === collection && op.id === id,
  );
  if (problem?.state !== "error" || problem.action !== "update") return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      <span role="alert">
        {recovery.failedId === problem.mutationId ? failedNotice : notice}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={recovery.busy}
        onClick={() => recovery.retry(problem.mutationId)}
      >
        {label}
      </Button>
    </div>
  );
}
