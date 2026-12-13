import React from "react";
import type { RouteObject, RouterState } from "react-router";

import { HeadSeo } from "./components/head-seo";
import { AppLayout } from "./components/layouts/app-layout";
import { OrgLayout } from "./components/org-layout";
import { OrgRedirect } from "./components/org-redirect";
import { ProtectedRoute } from "./components/protected-route";
import { Spinner } from "./components/ui/spinner";
import { DashboardPage } from "./pages/dashboard-page";

import {
  loadWorkflowsPage,
  getLoadedWorkflowsPage,
  getLoadedTemplatesPage,
  loadTemplatesPage,
} from "./pages/workflows-loader";

// Keep the dashboard eager. Other pages load inside their existing guards
// and layouts, so an unauthorized route never mounts its page component.
function lazyPage<K extends string>(
  load: () => Promise<Record<K, React.ComponentType>>,
  name: K,
) {
  const Page = React.lazy<React.ComponentType>(async () => ({
    default: (await load())[name],
  }));
  return function DeferredPage() {
    return (
      <React.Suspense
        fallback={
          <div
            role="status"
            className="flex flex-1 items-center justify-center gap-2 p-6"
          >
            <Spinner aria-hidden="true" />
            Loading...
          </div>
        }
      >
        <Page />
      </React.Suspense>
    );
  };
}

const ApiKeysPage = lazyPage(
  () => import("./pages/api-keys-page"),
  "ApiKeysPage",
);
const BriefPage = lazyPage(() => import("./pages/brief-page"), "BriefPage");
const BotDiscordDetailPage = lazyPage(
  () => import("./pages/bot-discord-detail-page"),
  "BotDiscordDetailPage",
);
const BotSlackDetailPage = lazyPage(
  () => import("./pages/bot-slack-detail-page"),
  "BotSlackDetailPage",
);
const BotTelegramDetailPage = lazyPage(
  () => import("./pages/bot-telegram-detail-page"),
  "BotTelegramDetailPage",
);
const BotWhatsAppDetailPage = lazyPage(
  () => import("./pages/bot-whatsapp-detail-page"),
  "BotWhatsAppDetailPage",
);
const BotsPage = lazyPage(() => import("./pages/bots-page"), "BotsPage");
const DatabaseConsolePage = lazyPage(
  () => import("./pages/database-console-page"),
  "DatabaseConsolePage",
);
const DatabaseExplorerPage = lazyPage(
  () => import("./pages/database-explorer-page"),
  "DatabaseExplorerPage",
);
const DatabasesPage = lazyPage(
  () => import("./pages/databases-page"),
  "DatabasesPage",
);
const DatasetDetailPage = lazyPage(
  () => import("./pages/dataset-detail-page"),
  "DatasetDetailPage",
);
const DatasetsPage = lazyPage(
  () => import("./pages/datasets-page"),
  "DatasetsPage",
);
const EditorPage = lazyPage(() => import("./pages/editor-page"), "EditorPage");
const EmailInboxPage = lazyPage(
  () => import("./pages/email-inbox-page"),
  "EmailInboxPage",
);
const EmailsPage = lazyPage(() => import("./pages/emails-page"), "EmailsPage");
const ExecutionDetailPage = lazyPage(
  () => import("./pages/execution-detail-page"),
  "ExecutionDetailPage",
);
const ExecutionsPage = lazyPage(
  () => import("./pages/executions-page"),
  "ExecutionsPage",
);
const FeedbackFormPage = lazyPage(
  () => import("./pages/feedback-form-page"),
  "FeedbackFormPage",
);
const FeedbackPage = lazyPage(
  () => import("./pages/feedback-page"),
  "FeedbackPage",
);
const FormPage = lazyPage(() => import("./pages/form-page"), "FormPage");
const FormTriggerPage = lazyPage(
  () => import("./pages/form-trigger-page"),
  "FormTriggerPage",
);
const IntegrationsPage = lazyPage(
  () => import("./pages/integrations-page"),
  "IntegrationsPage",
);
const NotFoundPage = lazyPage(
  () => import("./pages/not-found-page"),
  "NotFoundPage",
);
const PlaygroundExecutePage = lazyPage(
  () => import("./pages/playground-execute-page"),
  "PlaygroundExecutePage",
);
const PlaygroundPage = lazyPage(
  () => import("./pages/playground-page"),
  "PlaygroundPage",
);
const QueuesPage = lazyPage(() => import("./pages/queues-page"), "QueuesPage");
const SchemasPage = lazyPage(
  () => import("./pages/schemas-page"),
  "SchemasPage",
);
const SecretsPage = lazyPage(
  () => import("./pages/secrets-page"),
  "SecretsPage",
);
const TemplateDetailPage = lazyPage(
  () => import("./pages/template-detail-page"),
  "TemplateDetailPage",
);
const TemplatePreviewPage = lazyPage(
  () => import("./pages/template-preview-page"),
  "TemplatePreviewPage",
);
const TemplateTryPage = lazyPage(
  () => import("./pages/template-try-page"),
  "TemplateTryPage",
);
const DeferredTemplatesPage = lazyPage(loadTemplatesPage, "TemplatesPage");
function TemplatesPage() {
  const [Page] = React.useState(
    () => getLoadedTemplatesPage() ?? DeferredTemplatesPage,
  );
  return <Page />;
}
const DeferredWorkflowsPage = lazyPage(loadWorkflowsPage, "WorkflowsPage");
function WorkflowsPage() {
  // A resolved import still suspends on the first lazy render. Keep the
  // initial component stable so a cold page never remounts after loading.
  const [Page] = React.useState(
    () => getLoadedWorkflowsPage() ?? DeferredWorkflowsPage,
  );
  return <Page />;
}

const NativeWorkflowEditorPage = lazyPage(
  () => import("./features/native-flows/native-workflow-editor-page"),
  "NativeWorkflowEditorPage",
);

export interface RouteHandle {
  head?:
    | React.ReactElement
    | ((
        params: Readonly<Record<string, string | undefined>>,
        context: {
          url: URL;
          location: RouterState["location"];
        },
      ) => React.ReactElement);
}

export type AppRouteObject = RouteObject & {
  handle?: RouteHandle;
};

// Keep standalone administration, billing and membership code out of
// the embedded bundle. Retain the boundary below for future route additions.
export const routes: AppRouteObject[] = (
  [
    {
      path: "/",
      element: <OrgRedirect to="/org/:organizationId/dashboard" />,
    },
    {
      path: "/login",
      element: (
        <AppLayout>
          <main className="mx-auto max-w-xl p-8">
            <h1 className="text-xl font-semibold">Savia session required</h1>
            <p className="mt-2 text-muted-foreground">
              Sign in to Savia in the parent workspace, then reopen Savia Flows.
            </p>
          </main>
        </AppLayout>
      ),
    },
    {
      path: "/org/:organizationId/dashboard",
      element: (
        <OrgLayout title="Dashboard">
          <ProtectedRoute>
            <DashboardPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Dashboard - Savia Flows" /> },
    },
    {
      path: "/workflows",
      element: <OrgRedirect to="/org/:organizationId/workflows" />,
    },
    {
      path: "/org/:organizationId/workflows",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <WorkflowsPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Workflows - Workflows - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/native-flows/:id",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <NativeWorkflowEditorPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: {
        head: <HeadSeo title="Savia workflow - Workflows - Savia Flows" />,
      },
    },
    {
      path: "/start",
      element: <OrgRedirect to="/org/:organizationId/start" />,
    },
    {
      // An optional segment keeps the editor attached to the same socket as
      // the first request adds its session to the URL.
      path: "/org/:organizationId/start/:sessionId?",
      element: (
        <OrgLayout title="Start" focused>
          <ProtectedRoute>
            <BriefPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Start - Savia Flows" /> },
    },
    {
      path: "/templates",
      element: <OrgRedirect to="/org/:organizationId/templates" />,
    },
    {
      path: "/org/:organizationId/templates",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <TemplatesPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Templates - Workflows - Savia Flows" /> },
    },
    {
      path: "/templates/:templateId",
      element: <OrgRedirect to="/org/:organizationId/templates/:templateId" />,
    },
    {
      path: "/org/:organizationId/templates/:templateId",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <TemplateDetailPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Template Details - Savia Flows" /> },
    },
    {
      path: "/templates/:templateId/try",
      element: (
        <OrgRedirect to="/org/:organizationId/templates/:templateId/try" />
      ),
    },
    {
      path: "/org/:organizationId/templates/:templateId/try",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <TemplateTryPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Creating Workflow - Savia Flows" /> },
    },
    {
      path: "/executions",
      element: <OrgRedirect to="/org/:organizationId/executions" />,
    },
    {
      path: "/org/:organizationId/executions",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <ExecutionsPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: {
        head: <HeadSeo title="Executions - Workflows - Savia Flows" />,
      },
    },
    {
      path: "/datasets",
      element: <OrgRedirect to="/org/:organizationId/datasets" />,
    },
    {
      path: "/org/:organizationId/datasets",
      element: (
        <OrgLayout title="Datasets">
          <ProtectedRoute>
            <DatasetsPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Datasets - Datasets - Savia Flows" /> },
    },
    {
      path: "/feedback",
      element: <OrgRedirect to="/org/:organizationId/feedback" />,
    },
    {
      path: "/org/:organizationId/feedback",
      element: (
        <OrgLayout title="Feedback">
          <ProtectedRoute>
            <FeedbackPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Feedback - Savia Flows" /> },
    },
    {
      path: "/api-keys",
      element: <OrgRedirect to="/org/:organizationId/api-keys" />,
    },
    {
      path: "/org/:organizationId/api-keys",
      element: (
        <OrgLayout title="Settings">
          <ProtectedRoute>
            <ApiKeysPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="API Keys - Settings - Savia Flows" /> },
    },
    {
      path: "/secrets",
      element: <OrgRedirect to="/org/:organizationId/secrets" />,
    },
    {
      path: "/org/:organizationId/secrets",
      element: (
        <OrgLayout title="Settings">
          <ProtectedRoute>
            <SecretsPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Secrets - Settings - Savia Flows" /> },
    },
    {
      path: "/integrations",
      element: <OrgRedirect to="/org/:organizationId/integrations" />,
    },
    {
      path: "/org/:organizationId/integrations",
      element: (
        <OrgLayout title="Settings">
          <ProtectedRoute>
            <IntegrationsPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: {
        head: <HeadSeo title="Integrations - Settings - Savia Flows" />,
      },
    },
    {
      path: "/org/:organizationId/datasets/:datasetId",
      element: (
        <OrgLayout title="Datasets">
          <ProtectedRoute>
            <DatasetDetailPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: {
        head: <HeadSeo title="Dataset Details - Datasets - Savia Flows" />,
      },
    },
    {
      path: "/databases",
      element: <OrgRedirect to="/org/:organizationId/databases" />,
    },
    {
      path: "/org/:organizationId/databases",
      element: (
        <OrgLayout title="Databases">
          <ProtectedRoute>
            <DatabasesPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Databases - Databases - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/databases/:id/console",
      element: (
        <OrgLayout title="Database Console">
          <ProtectedRoute>
            <DatabaseConsolePage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Console - Database - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/databases/:id/explorer",
      element: (
        <OrgLayout title="Database Explorer">
          <ProtectedRoute>
            <DatabaseExplorerPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Explorer - Database - Savia Flows" /> },
    },
    {
      path: "/schemas",
      element: <OrgRedirect to="/org/:organizationId/schemas" />,
    },
    {
      path: "/org/:organizationId/schemas",
      element: (
        <OrgLayout title="Schemas">
          <ProtectedRoute>
            <SchemasPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Schemas - Savia Flows" /> },
    },
    {
      path: "/queues",
      element: <OrgRedirect to="/org/:organizationId/queues" />,
    },
    {
      path: "/org/:organizationId/queues",
      element: (
        <OrgLayout title="Queues">
          <ProtectedRoute>
            <QueuesPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Queues - Queues - Savia Flows" /> },
    },
    {
      path: "/emails",
      element: <OrgRedirect to="/org/:organizationId/emails" />,
    },
    {
      path: "/org/:organizationId/emails",
      element: (
        <OrgLayout title="Emails">
          <ProtectedRoute>
            <EmailsPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Emails - Emails - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/emails/:emailId",
      element: (
        <OrgLayout title="Emails">
          <ProtectedRoute>
            <EmailInboxPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Inbox - Emails - Savia Flows" /> },
    },
    {
      path: "/bots",
      element: <OrgRedirect to="/org/:organizationId/bots" />,
    },
    {
      path: "/discord-bots",
      element: <OrgRedirect to="/org/:organizationId/bots" />,
    },
    {
      path: "/org/:organizationId/discord-bots",
      element: <OrgRedirect to="/org/:organizationId/bots" />,
    },
    {
      path: "/telegram-bots",
      element: <OrgRedirect to="/org/:organizationId/bots" />,
    },
    {
      path: "/org/:organizationId/telegram-bots",
      element: <OrgRedirect to="/org/:organizationId/bots" />,
    },
    {
      path: "/org/:organizationId/bots",
      element: (
        <OrgLayout title="Bots">
          <ProtectedRoute>
            <BotsPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Bots - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/bots/discord/:id",
      element: (
        <OrgLayout title="Bots">
          <ProtectedRoute>
            <BotDiscordDetailPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Bot Details - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/bots/telegram/:id",
      element: (
        <OrgLayout title="Bots">
          <ProtectedRoute>
            <BotTelegramDetailPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Bot Details - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/bots/slack/:id",
      element: (
        <OrgLayout title="Bots">
          <ProtectedRoute>
            <BotSlackDetailPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Bot Details - Savia Flows" /> },
    },
    {
      path: "/org/:organizationId/bots/whatsapp/:id",
      element: (
        <OrgLayout title="Bots">
          <ProtectedRoute>
            <BotWhatsAppDetailPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Account Details - Savia Flows" /> },
    },

    {
      path: "/org/:organizationId/executions/:executionId",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <ExecutionDetailPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: {
        head: <HeadSeo title="Execution Details - Workflows - Savia Flows" />,
      },
    },
    {
      path: "/playground",
      element: <OrgRedirect to="/org/:organizationId/playground" />,
    },
    {
      path: "/playground/:nodeType",
      element: <OrgRedirect to="/org/:organizationId/playground/:nodeType" />,
    },
    {
      path: "/org/:organizationId/playground",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <PlaygroundPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: {
        head: <HeadSeo title="Playground - Workflows - Savia Flows" />,
      },
    },
    {
      path: "/org/:organizationId/playground/:nodeType",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <PlaygroundExecutePage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: {
        head: <HeadSeo title="Playground - Workflows - Savia Flows" />,
      },
    },
    {
      path: "/org/:organizationId/workflows/:id",
      element: (
        <OrgLayout title="Workflows">
          <ProtectedRoute>
            <EditorPage />
          </ProtectedRoute>
        </OrgLayout>
      ),
      handle: { head: <HeadSeo title="Edit Workflow - Savia Flows" /> },
    },
    {
      path: "/form/:signedToken",
      element: <FormPage />,
      handle: {
        head: <HeadSeo title="Form - Savia Flows" />,
      },
    },
    {
      path: "/forms/:workflowId",
      element: <FormTriggerPage />,
      handle: {
        head: <HeadSeo title="Form - Savia Flows" />,
      },
    },
    {
      path: "/feedback/:signedToken",
      element: <FeedbackFormPage />,
      handle: {
        head: <HeadSeo title="Feedback - Savia Flows" />,
      },
    },
    {
      path: "/embed/templates/:templateId",
      element: <TemplatePreviewPage />,
      handle: {
        head: <HeadSeo title="Template Preview - Savia Flows" />,
      },
    },
    {
      path: "*",
      element: (
        <AppLayout>
          <NotFoundPage />
        </AppLayout>
      ),
      handle: { head: <HeadSeo title="Page Not Found - Savia Flows" /> },
    },
  ] as AppRouteObject[]
).filter((route) => {
  const path = route.path ?? "";
  return !(
    path === "/org" ||
    path === "/settings" ||
    path.startsWith("/settings/") ||
    path === "/admin" ||
    path.startsWith("/admin/") ||
    path === "/billing" ||
    path === "/members" ||
    path === "/org/:organizationId/members" ||
    path === "/org/:organizationId/billing"
  );
});
