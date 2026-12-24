import type {
  CreateWorkflowRequest,
  WorkflowRuntime,
  WorkflowTrigger,
} from "@savia/flows-types";
import ClipboardList from "lucide-react/icons/clipboard-list";
import Clock from "lucide-react/icons/clock";
import FileText from "lucide-react/icons/file-text";
import Globe from "lucide-react/icons/globe";
import Hash from "lucide-react/icons/hash";
import Inbox from "lucide-react/icons/inbox";
import Layers from "lucide-react/icons/layers";
import Mail from "lucide-react/icons/mail";
import MessageCircle from "lucide-react/icons/message-circle";
import MessageSquare from "lucide-react/icons/message-square";
import Play from "lucide-react/icons/play";
import Send from "lucide-react/icons/send";
import Webhook from "lucide-react/icons/webhook";
import X from "lucide-react/icons/x";
import Zap from "lucide-react/icons/zap";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useNodeTypes } from "@/services/type-service";
import { buildInitialTriggerNodes } from "./trigger-node-mapping";
import { cn } from "@/utils/utils";
import { useFlowsMessages } from "@/savia/messages";

const workflowTriggers = [
  {
    trigger: "manual" as WorkflowTrigger,
    title: "Manual",
    description:
      "Run the workflow yourself from the editor whenever you need it.",
    icon: Play,
  },
  {
    trigger: "scheduled" as WorkflowTrigger,
    title: "Scheduled",
    description: "Runs automatically on a recurring schedule you define.",
    icon: Clock,
  },
  {
    trigger: "http_webhook" as WorkflowTrigger,
    title: "HTTP Webhook",
    description:
      "An HTTP endpoint that starts the workflow and responds immediately with an execution ID.",
    icon: Webhook,
  },
  {
    trigger: "http_request" as WorkflowTrigger,
    title: "HTTP Request",
    description:
      "An HTTP endpoint that runs the workflow and waits for completion to respond with the result.",
    icon: Globe,
  },
  {
    trigger: "form_webhook" as WorkflowTrigger,
    title: "Form Webhook",
    description:
      "A public form that starts the workflow in the background when someone submits it.",
    icon: ClipboardList,
  },
  {
    trigger: "form_request" as WorkflowTrigger,
    title: "Form Request",
    description:
      "A public form that runs the workflow on submit and waits for completion to show the result.",
    icon: FileText,
  },
  {
    trigger: "email_message" as WorkflowTrigger,
    title: "Email Message",
    description: "Runs whenever the workflow receives an email message.",
    icon: Mail,
  },
  {
    trigger: "queue_message" as WorkflowTrigger,
    title: "Queue Message",
    description: "Runs for each message posted to your queue.",
    icon: Inbox,
  },
  {
    trigger: "discord_event" as WorkflowTrigger,
    title: "Discord Event",
    description:
      "Runs when a message is posted in your connected Discord server.",
    icon: MessageSquare,
  },
  {
    trigger: "telegram_event" as WorkflowTrigger,
    title: "Telegram Event",
    description: "Runs when your connected Telegram bot receives a message.",
    icon: Send,
  },
  {
    trigger: "whatsapp_event" as WorkflowTrigger,
    title: "WhatsApp Event",
    description:
      "Runs when a message arrives on your connected WhatsApp number.",
    icon: MessageCircle,
  },
  {
    trigger: "slack_event" as WorkflowTrigger,
    title: "Slack Event",
    description:
      "Runs when a message is posted in your connected Slack workspace.",
    icon: Hash,
  },
];

const runtimeTypes = [
  {
    type: "workflow" as WorkflowRuntime,
    title: "Resilient",
    description:
      "Persisted execution that survives failures. Best for long-running workflows.",
    icon: Layers,
  },
  {
    type: "worker" as WorkflowRuntime,
    title: "Responsive",
    description:
      "Immediate execution with lowest latency. Best for quick workflows under 30 seconds.",
    icon: Zap,
  },
];

export type CreateWorkflowDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateWorkflow: (request: CreateWorkflowRequest) => Promise<void>;
};

export function CreateWorkflowDialog({
  open,
  onOpenChange,
  onCreateWorkflow,
}: CreateWorkflowDialogProps) {
  const t = useFlowsMessages();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const { nodeTypes, nodeTypesError, isNodeTypesLoading, mutateNodeTypes } =
    useNodeTypes(open ? { revalidateOnFocus: false } : null);
  const [newWorkflowName, setNewWorkflowName] = useState("");
  const [newWorkflowDescription, setNewWorkflowDescription] = useState("");
  const [workflowTrigger, setWorkflowTrigger] =
    useState<WorkflowTrigger>("manual");
  const [workflowRuntime, setWorkflowRuntime] =
    useState<WorkflowRuntime>("workflow");
  const [hoveredTrigger, setHoveredTrigger] = useState<WorkflowTrigger | null>(
    null,
  );
  const [hoveredRuntime, setHoveredRuntime] = useState<WorkflowRuntime | null>(
    null,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);

  const triggerCaption = workflowTriggers.find(
    (t) => t.trigger === (hoveredTrigger ?? workflowTrigger),
  )?.description;
  const runtimeCaption = runtimeTypes.find(
    (r) => r.type === (hoveredRuntime ?? workflowRuntime),
  )?.description;

  const handleCreateWorkflow = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (
      !open ||
      isSubmitting ||
      !newWorkflowName.trim() ||
      isNodeTypesLoading ||
      nodeTypesError
    )
      return;
    setUnconfirmed(false);
    setIsSubmitting(true);
    try {
      await onCreateWorkflow({
        name: newWorkflowName,
        trigger: workflowTrigger,
        description: newWorkflowDescription || undefined,
        runtime: workflowRuntime,
        nodes: buildInitialTriggerNodes(workflowTrigger, nodeTypes),
        edges: [],
      });
      setNewWorkflowName("");
      setNewWorkflowDescription("");
      setWorkflowTrigger("manual");
      setWorkflowRuntime("workflow");
      onOpenChange(false);
    } catch {
      // The server might have committed the request before a disconnect.
      // Preserve the draft and let the user check rather than replay a POST.
      setUnconfirmed(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flows-dialog-content flows-create-dialog sm:max-w-4xl max-h-[85dvh] overflow-y-auto"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (
            window.matchMedia?.(
              "(max-width: 767px), (max-height: 500px), (pointer: coarse)",
            ).matches
          ) {
            titleRef.current?.focus({ preventScroll: true });
          } else {
            nameRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        <DialogHeader className="flows-create-dialog-header">
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {t("Create New Workflow")}
          </DialogTitle>
          <DialogClose asChild>
            <Button
              type="button"
              variant="outline"
              className="flows-create-dialog-close"
            >
              <X aria-hidden="true" />
              {t("Close")}
            </Button>
          </DialogClose>
        </DialogHeader>
        <form onSubmit={handleCreateWorkflow} className="space-y-4">
          <div>
            <Label htmlFor="name">{t("Workflow Name")}</Label>
            <Input
              id="name"
              ref={nameRef}
              value={newWorkflowName}
              onChange={(e) => setNewWorkflowName(e.target.value)}
              placeholder={t("Enter workflow name")}
              className="mt-2"
              required
              minLength={2}
              maxLength={64}
            />
          </div>
          <div>
            <Label htmlFor="description">{t("Description (Optional)")}</Label>
            <Textarea
              id="description"
              value={newWorkflowDescription}
              onChange={(e) => setNewWorkflowDescription(e.target.value)}
              placeholder={t("Describe what you are building")}
              className="mt-2"
              maxLength={256}
              rows={2}
            />
          </div>
          <div>
            <Label>{t("Trigger Type")}</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-2">
              {workflowTriggers.map((triggerOption) => {
                const IconComponent = triggerOption.icon;
                return (
                  <button
                    type="button"
                    aria-pressed={workflowTrigger === triggerOption.trigger}
                    key={triggerOption.trigger}
                    className={cn(
                      "flex items-center gap-2.5 border rounded-lg p-2 transition-all cursor-pointer",
                      workflowTrigger === triggerOption.trigger
                        ? "bg-accent border-primary/50"
                        : "hover:bg-muted/50",
                    )}
                    onClick={() => setWorkflowTrigger(triggerOption.trigger)}
                    onMouseEnter={() =>
                      setHoveredTrigger(triggerOption.trigger)
                    }
                    onMouseLeave={() => setHoveredTrigger(null)}
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10">
                      <IconComponent className="h-4 w-4 text-primary" />
                    </span>
                    <span className="font-medium text-sm text-left">
                      {t(triggerOption.title)}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground mt-2 min-h-4">
              {triggerCaption && t(triggerCaption)}
            </p>
          </div>
          <div>
            <Label>{t("Execution Mode")}</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2">
              {runtimeTypes.map((runtime) => {
                const IconComponent = runtime.icon;
                return (
                  <button
                    type="button"
                    aria-pressed={workflowRuntime === runtime.type}
                    key={runtime.type}
                    className={cn(
                      "flex items-center gap-2.5 border rounded-lg p-2 transition-all cursor-pointer",
                      workflowRuntime === runtime.type
                        ? "bg-accent border-primary/50"
                        : "hover:bg-muted/50",
                    )}
                    onClick={() => setWorkflowRuntime(runtime.type)}
                    onMouseEnter={() => setHoveredRuntime(runtime.type)}
                    onMouseLeave={() => setHoveredRuntime(null)}
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10">
                      <IconComponent className="h-4 w-4 text-primary" />
                    </span>
                    <span className="font-medium text-sm text-left">
                      {t(runtime.title)}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground mt-2 min-h-4">
              {runtimeCaption && t(runtimeCaption)}
            </p>
          </div>
          {unconfirmed && (
            <p role="alert">
              {t(
                "We couldn't confirm creation. Check your workflows before trying again.",
              )}
            </p>
          )}
          {nodeTypesError ? (
            <div role="alert">
              {t("Workflow node types could not be loaded.")}
              <Button
                type="button"
                variant="outline"
                onClick={() => void mutateNodeTypes()}
              >
                {t("Retry")}
              </Button>
            </div>
          ) : isNodeTypesLoading ? (
            <p role="status">{t("Loading workflow node types...")}</p>
          ) : null}
          <Button
            type="submit"
            className="w-full"
            disabled={
              isSubmitting ||
              !newWorkflowName.trim() ||
              isNodeTypesLoading ||
              !!nodeTypesError
            }
          >
            {t(isSubmitting ? "Creating..." : "Create Workflow")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
