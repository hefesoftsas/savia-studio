import { InsetLayout } from "@/components/layouts/inset-layout";
import { Spinner } from "@/components/ui/spinner";
import { useFlowsMessages } from "@/savia/core-messages";

export function InsetLoading({ title }: { title?: string }) {
  const t = useFlowsMessages();
  return (
    <InsetLayout title={title} childrenClassName="h-full">
      <div className="flex h-full items-center justify-center gap-2">
        <Spinner className="size-4 text-primary" />
        <p className="text-sm text-muted-foreground">{t("Loading...")}</p>
      </div>
    </InsetLayout>
  );
}
