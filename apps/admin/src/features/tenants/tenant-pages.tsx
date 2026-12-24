import "@/i18n/locales/administration";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useMessages } from "@/i18n/core";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { tenantSettingsMessages } from "./settings-messages";
import "@/features/service-credentials/service-credentials.css";
import { OfficeSettingsPanel } from "@/features/office-settings/office-settings-panel";
import { useAppServices } from "@/features/assistant/assistant-context";
import { TenantAccessUrl } from "@/features/tenant-branding/tenant-access-url";
import "@/features/tenant-branding/tenant-branding.css";
import { ResourceEditSync } from "@/realtime/resource-realtime";
import { EmailVerificationField } from "@/features/users/email-verification-field";
import {
  LinkBase,
  maxLength,
  minLength,
  required,
  useCreatePath,
  useGetOne,
  useRecordContext,
  useDelete,
  useEditContext,
  useListContext,
  usePermissions,
  useRedirect,
  useRefresh,
  useSaveContext,
  useTranslate,
} from "ra-core";
import { TenantUserCapacity } from "@/features/users/tenant-user-capacity";
import { TenantPagesSearchSettingsPanel } from "@/features/tenant-pages-search/tenant-pages-search-settings-panel";
import { TenantApiKeysPanel } from "@/features/tenant-api-keys/tenant-api-keys";
import { TenantMcpServersPanel } from "@/features/tenant-mcp-servers/tenant-mcp-servers";
import { TenantSignInLinks } from "@/features/tenant-sso/tenant-sign-in-links";
import { useFormContext, useWatch } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, ExternalLink, Trash2 } from "lucide-react";
import {
  AutocompleteInput,
  BooleanInput,
  CancelButton,
  Create,
  CreateButton,
  DataTable,
  Edit,
  EditButton,
  FormToolbar,
  List,
  RadioButtonGroupInput,
  ReferenceInput,
  SaveButton,
  SelectInput,
  SimpleForm,
  TextInput,
} from "@/components/admin";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { SortButton } from "@/components/admin/sort-button";
import { useIsMobile } from "@/hooks/use-mobile";
import { settingsMessages } from "@/i18n/locales/settings";
import { applyRealtimeListEvent } from "@/realtime/realtime-list";
import { useRealtimeTopics } from "@/realtime/use-realtime";
import type { UserRecord } from "@/api/identity-user-data-provider";
import type { TenantRecord } from "@/api/tenant-data-provider";
import { ApiClientError } from "@/api/api-client";
import type { AuthPermissions } from "@/auth/auth-session";
import { isOfflineError } from "@/offline/offline-error";
import { isReadAccessDenied, isReadNotFound } from "@/queries/read-state";
import { normalizeTenantSlug } from "@savia/tenant-host";
import { studioHref } from "@/features/studio/studio-navigation";
import { saviaRequestHref } from "@/features/savia-request/savia-request-route";
import { usePlatformConsole } from "./platform-console";
import { useCurrentTenant } from "./use-current-tenant";
import { tenantWorkspaceUrl } from "./tenant-workspace-url";

const tenantDeletionResultUnknown =
  "The server did not confirm the deletion. Check the tenant status before retrying.";
// A failed verification must not trigger Edit's missing-record redirect.
const tenantDeletionOutcomeMeta = { purpose: "cascade-delete-outcome" };

type TenantDeletionStatus =
  "unverified" | "unavailable" | "active" | "inactive" | "cleanup-failed";

function tenantCascadeDeleteErrorMessage(
  error: unknown,
): keyof typeof tenantSettingsMessages {
  const code = tenantMutationErrorCode(error);
  const candidate =
    typeof error === "object" && error !== null
      ? (error as Record<string, unknown>)
      : {};

  if (code === "TENANT_CLEANUP_UNAVAILABLE")
    return "Some cleanup services are unavailable. Refresh the tenant and retry the deletion.";
  if (code === "TENANT_REQUEST_CLEANUP_UNAVAILABLE")
    return "Savia Request cleanup failed. The tenant is inactive. Retry the deletion.";
  if (code === "TENANT_FILE_CLEANUP_UNAVAILABLE")
    return "Tenant file cleanup failed. The tenant is inactive. Retry the deletion.";
  if (code === "TENANT_AUTH_CLEANUP_UNAVAILABLE")
    return "Tenant authentication settings could not be removed. The tenant is inactive. Retry the deletion.";
  if (code === "TENANT_BRANDING_UPLOAD_IN_PROGRESS")
    return "A tenant image is still uploading. Wait for it to finish before retrying deletion.";
  if (code === "TENANT_PURGE_IN_PROGRESS")
    return "An operation is in progress for this tenant. Wait for it to finish before retrying.";
  if (code === "TENANT_CONFIRMATION_REQUIRED")
    return "The tenant name changed or did not match. Refresh the tenant and confirm using its current name.";
  if (candidate.status === 409)
    return "A conflict interrupted the deletion. Refresh the tenant and try again.";
  if (code === "TENANT_NOT_FOUND" || candidate.status === 404)
    return "This tenant no longer exists. Return to the tenant list and refresh it.";
  if (
    code === "REQUEST_TIMEOUT" ||
    code === "UNEXPECTED_SUCCESS_RESPONSE" ||
    candidate.status === 408 ||
    isOfflineError(error)
  )
    return tenantDeletionResultUnknown;
  return "Could not delete the tenant. Retry or contact a platform administrator.";
}

function tenantMutationErrorCode(error: unknown): string | undefined {
  const candidate =
    typeof error === "object" && error !== null
      ? (error as Record<string, unknown>)
      : {};
  const nested =
    typeof candidate.body === "object" && candidate.body !== null
      ? (candidate.body as Record<string, unknown>).error
      : undefined;
  const nestedRecord =
    typeof nested === "object" && nested !== null
      ? (nested as Record<string, unknown>)
      : undefined;
  const code =
    (typeof candidate.code === "string" && candidate.code) ||
    (typeof nestedRecord?.code === "string" ? nestedRecord.code : undefined);
  return code;
}

const temporaryPasswordSource = "initialUser.temporaryPassword";
const tenantCreationUnconfirmed =
  "Savia could not confirm the tenant creation. Check the tenant list before trying again.";
const tenantTransferResultUnavailable =
  "This transfer already completed, but its tenant is no longer available. Refresh the tenant list before starting another transfer.";
const tenantTransferRequestConflict =
  "This transfer retry no longer matches its original request. Refresh the tenant list before starting another transfer.";

type TenantCreateSubmissionError = {
  message: keyof typeof tenantSettingsMessages;
  field?: typeof temporaryPasswordSource;
};

function tenantCreateErrorMessage(
  error: unknown,
  code: string | undefined,
): keyof typeof tenantSettingsMessages {
  switch (code) {
    case "VERIFICATION_EMAIL_UNAVAILABLE":
      return "Verification email could not be sent. Check email delivery and try again.";
    case "PASSWORD_RESET_EMAIL_UNAVAILABLE":
      return "The password setup email could not be sent. Use a temporary password or check email delivery.";
    case "IDENTITY_EMAIL_CONFLICT":
      return "An account already uses this email. Choose an existing user or use a different email.";
    case "USER_NOT_FOUND":
      return "This user is unavailable. Choose another active user.";
    case "TENANT_EXISTING_USER_REQUIRED":
      return "Select the existing user to transfer.";
    case "TENANT_TRANSFER_RESULT_UNAVAILABLE":
      return tenantTransferResultUnavailable;
    case "TENANT_TRANSFER_REQUEST_CONFLICT":
      return tenantTransferRequestConflict;
    case "TENANT_TEMPORARY_PASSWORD_INVALID":
      return "The temporary password must contain 12 to 128 characters.";
    case "IDENTITY_ACCESS_CHANGE_IN_PROGRESS":
      return "Another access change is in progress for this user. Wait for it to finish before trying again.";
    case "TENANT_PURGE_IN_PROGRESS":
      return "An operation is in progress for the user's current tenant. Wait for it to finish before trying again.";
    case "TENANT_CONFLICT": {
      const details =
        error instanceof ApiClientError
          ? (error.details as
              { error?: { reason?: unknown } } | null | undefined)
          : undefined;
      if (details?.error?.reason === "LAST_ACTIVE_MEMBER")
        return "This user is the last active member of their organization. Add another member there before transferring them.";
      if (details?.error?.reason === "PLATFORM_ADMIN")
        return "This user is a platform administrator. Revoke that role before transferring them.";
      break;
    }
    case "REQUEST_TIMEOUT":
    case "TENANT_CREATION_UNCONFIRMED":
    case "UNEXPECTED_HTML_RESPONSE":
      return tenantCreationUnconfirmed;
  }
  const status = error instanceof ApiClientError ? error.status : undefined;
  if (
    code !== "AUTHENTICATION_UNAVAILABLE" &&
    (status === undefined || status === 0 || status === 408 || status >= 500)
  )
    return tenantCreationUnconfirmed;
  return "Could not create the tenant. Review the information and try again.";
}

function requiredName(max: number) {
  const validateRequired = required();
  const validateLength = maxLength(max);
  return Object.assign(
    (value: string | null | undefined, values: unknown) => {
      const trimmed = value?.trim();
      return (
        validateRequired(trimmed, values) ?? validateLength(trimmed, values)
      );
    },
    { isRequired: true },
  );
}

const validateTenantName = requiredName(200);
const validateAdminName = requiredName(100);
const adminEmailSchema = z.email();
const validateAdminEmail = [
  required(),
  (value: unknown) =>
    adminEmailSchema.safeParse(value).success
      ? undefined
      : "ra.validation.email",
];

function TenantFields() {
  const translate = useTranslate();
  return (
    <>
      <TextInput
        source="name"
        label={translate("savia.tenants.fields.name", {
          _: "Nombre del tenant",
        })}
        validate={validateTenantName}
      />
      <p className="text-sm text-muted-foreground md:col-span-2">
        {translate("savia.tenants.fields.urlHelper", {
          _: "La URL del tenant se asigna automáticamente a partir de su nombre y no cambia al renombrarlo.",
        })}
      </p>
      <BooleanInput
        source="isActive"
        label={translate("savia.tenants.fields.isActive", {
          _: "Activo",
        })}
        helperText={translate("savia.tenants.fields.isActiveHelper", {
          _: "Desactivar el tenant suspende el acceso de sus miembros.",
        })}
      />
    </>
  );
}

function InitialTenantUserFields({
  submissionError,
}: {
  submissionError?: TenantCreateSubmissionError;
}) {
  const translate = useTranslate();
  const t = useMessages(tenantSettingsMessages);
  const createPath = useCreatePath();
  const { getValues, setError } = useFormContext();
  const memberMode = useWatch({ name: "memberMode" }) ?? "new";

  useEffect(() => {
    if (!submissionError?.field || getValues("memberMode") === "existing")
      return;
    setError(
      submissionError.field,
      { type: "server", message: t(submissionError.message) },
      { shouldFocus: true },
    );
  }, [getValues, setError, submissionError, t]);

  return (
    <>
      <RadioButtonGroupInput
        source="memberMode"
        label={translate("savia.tenants.fields.memberMode", {
          _: "Primer administrador",
        })}
        choices={[
          {
            id: "new",
            name: translate("savia.tenants.fields.memberModeNew", {
              _: "Crear usuario nuevo",
            }),
          },
          {
            id: "existing",
            name: translate("savia.tenants.fields.memberModeExisting", {
              _: "Transferir usuario existente",
            }),
          },
        ]}
        row
      />
      {memberMode === "existing" ? (
        <ExistingTenantMemberFields />
      ) : (
        <>
          <TextInput
            source="initialUser.email"
            label={translate("savia.tenants.fields.initialAdminEmail", {
              _: "Correo del primer administrador",
            })}
            type="email"
            validate={validateAdminEmail}
          />
          <TextInput
            source="initialUser.firstName"
            label={translate("savia.tenants.fields.initialAdminFirstName", {
              _: "Nombres del primer administrador",
            })}
            validate={validateAdminName}
          />
          <TextInput
            source="initialUser.lastName"
            label={translate("savia.tenants.fields.initialAdminLastName", {
              _: "Apellidos del primer administrador",
            })}
            validate={validateAdminName}
          />
          <TextInput
            source={temporaryPasswordSource}
            label={translate("savia.tenants.fields.temporaryPassword", {
              _: "Contraseña temporal",
            })}
            type="password"
            validate={[minLength(12), maxLength(128)]}
            helperText={translate(
              "savia.tenants.fields.temporaryPasswordHelper",
              {
                _: "Si la ingresas, usa de 12 a 128 caracteres. Si la dejas vacía, se enviará un enlace para definirla.",
              },
            )}
          />
          <EmailVerificationField source="initialUser.emailVerified" />
        </>
      )}
      {submissionError &&
        (!submissionError.field || memberMode === "existing") && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>
              <p>{t(submissionError.message)}</p>
              {[
                tenantCreationUnconfirmed,
                tenantTransferResultUnavailable,
                tenantTransferRequestConflict,
              ].includes(submissionError.message) && (
                <LinkBase
                  to={createPath({ resource: "tenants", type: "list" })}
                  target="_blank"
                  rel="noopener"
                  className="font-medium underline underline-offset-4"
                >
                  {t("View tenants in a new tab")}
                </LinkBase>
              )}
            </AlertDescription>
          </Alert>
        )}
    </>
  );
}

function tenantMemberLabel(user: UserRecord) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left whitespace-normal">
      <span className="break-words font-medium">
        {user.displayName || user.email}
      </span>{" "}
      {user.displayName && (
        <span className="break-all text-xs text-muted-foreground">
          {user.email}
        </span>
      )}
    </span>
  );
}

function ExistingTenantMemberFields() {
  const translate = useTranslate();
  return (
    <>
      <ReferenceInput
        source="existingUserId"
        reference="users"
        filter={{ platformAdmin: false, isActive: true }}
        perPage={100}
        sort={{ field: "displayName", order: "ASC" }}
      >
        <AutocompleteInput
          optionText={tenantMemberLabel}
          inputText={tenantMemberLabel}
          popoverClassName="w-(--radix-popover-trigger-width)"
          label={translate("savia.tenants.fields.existingUser", {
            _: "Usuario existente",
          })}
          helperText={translate("savia.tenants.fields.existingUserHelper", {
            _: "El usuario dejará su organización actual: la transferencia no comparte la cuenta.",
          })}
          validate={required()}
        />
      </ReferenceInput>
      <SelectInput
        source="existingRole"
        label={translate("savia.tenants.fields.existingRole", {
          _: "Rol en el nuevo tenant",
        })}
        choices={[
          {
            id: "tenant_admin",
            name: translate("savia.users.roles.tenant_admin", {
              _: "Administrador de tenant",
            }),
          },
          {
            id: "operator",
            name: translate("savia.users.roles.operator", { _: "Operador" }),
          },
          {
            id: "viewer",
            name: translate("savia.users.roles.viewer", {
              _: "Solo lectura",
            }),
          },
        ]}
        validate={required()}
      />
      <p className="text-sm text-muted-foreground md:col-span-2">
        {translate("savia.tenants.fields.existingUserWarning", {
          _: "No se puede transferir al último miembro activo de su organización ni a un administrador de plataforma.",
        })}
      </p>
    </>
  );
}

function TenantListActions({
  mobile,
  platformActions,
}: {
  mobile: boolean;
  platformActions: boolean;
}) {
  const translate = useTranslate();
  const queryClient = useQueryClient();
  useRealtimeTopics({
    topics: ["tenants"],
    enabled: platformActions,
    onConnected: (reason) => {
      if (reason === "subscription-change") return;
      void queryClient.invalidateQueries({ queryKey: ["tenants"] });
    },
    onEvent: (event) => {
      applyRealtimeListEvent(queryClient, "tenants", event);
    },
  });
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {mobile && <SortButton fields={["name", "idSlug", "kind", "isActive"]} />}
      {platformActions && (
        <CreateButton
          label={translate("savia.tenants.newTenant", { _: "Nuevo tenant" })}
        />
      )}
    </div>
  );
}

function tenantUsersPath(usersPath: string, tenantId: number) {
  const query = new URLSearchParams({
    filter: JSON.stringify({ tenantId }),
  });
  return `${usersPath}?${query}`;
}

export function TenantList() {
  const translate = useTranslate();
  const mobile = useIsMobile();
  const createPath = useCreatePath();
  const { permissions } = usePermissions<AuthPermissions>();
  const workspace = useCurrentTenant();
  const platformActions = !workspace.isDedicated;
  const canOpenWorkspace =
    platformActions && permissions?.canManageIdentity === true;
  const usersPath = createPath({ resource: "users", type: "list" });

  return (
    <List<TenantRecord>
      title={translate("savia.tenants.title", { _: "Tenants" })}
      sort={{ field: "name", order: "ASC" }}
      actions={
        <TenantListActions mobile={mobile} platformActions={platformActions} />
      }
    >
      {mobile ? (
        <TenantMobileList
          usersPath={usersPath}
          canOpenWorkspace={canOpenWorkspace}
        />
      ) : (
        <TenantTable
          usersPath={usersPath}
          canOpenWorkspace={canOpenWorkspace}
        />
      )}
    </List>
  );
}

type TenantListViewProps = {
  usersPath: string;
  canOpenWorkspace: boolean;
};

function TenantWorkspaceAction({ record }: { record: TenantRecord }) {
  const t = useMessages(tenantSettingsMessages);
  const href =
    record.kind === "commercial" && record.isActive
      ? tenantWorkspaceUrl(record.idSlug, window.location.hostname)
      : undefined;
  if (!href) return null;
  return (
    <Button asChild variant="outline" size="sm" className="min-h-11 sm:min-h-8">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("Open workspace for %{name}", { name: record.name })}
        onClick={(event) => event.stopPropagation()}
      >
        {t("Open workspace")}
        <ExternalLink aria-hidden="true" />
      </a>
    </Button>
  );
}

function TenantMobileList({
  usersPath,
  canOpenWorkspace,
}: TenantListViewProps) {
  const { data, isPending } = useListContext<TenantRecord>();
  const translate = useTranslate();
  const t = useMessages(settingsMessages);

  if (isPending) {
    return (
      <div
        role="status"
        aria-label={t("Cargando datos…")}
        className="rounded-md border p-4"
      >
        <Skeleton className="mb-3 h-4 w-2/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
    );
  }

  if (!data?.length) {
    return (
      <Alert>
        <AlertDescription>
          {translate("ra.navigation.no_results", {
            name: "resultados",
            _: "No se encontraron resultados.",
          })}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <ul role="list" className="divide-y rounded-md border">
      {data.map((record) => (
        <li key={record.id} className="flex items-start gap-3 p-3">
          <div className="min-w-0 flex-1">
            <LinkBase
              to={tenantUsersPath(usersPath, record.id)}
              className="flex min-h-11 flex-col justify-center rounded-sm wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="font-semibold">{record.name}</span>
              <span className="text-sm text-muted-foreground">
                {record.idSlug}
              </span>
            </LinkBase>
            <div className="mt-2 flex flex-wrap gap-2">
              <TenantKindBadge record={record} />
              <TenantStatusBadge record={record} />
            </div>
            {canOpenWorkspace && (
              <div className="mt-2 empty:hidden">
                <TenantWorkspaceAction record={record} />
              </div>
            )}
          </div>
          {record.kind === "commercial" && (
            <div className="shrink-0 [&_a]:size-11">
              <EditButton record={record} iconOnly />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function TenantTable({ usersPath, canOpenWorkspace }: TenantListViewProps) {
  const translate = useTranslate();

  return (
    <DataTable<TenantRecord>
      rowClick={(_id, _resource, record) =>
        tenantUsersPath(usersPath, record.id)
      }
      bulkActionButtons={false}
    >
      <DataTable.Col
        source="name"
        label={translate("savia.tenants.table.tenant", { _: "Tenant" })}
      />
      <DataTable.Col
        source="idSlug"
        label={translate("savia.tenants.table.identifier", {
          _: "Identificador",
        })}
      />
      <DataTable.Col<TenantRecord>
        source="kind"
        label={translate("savia.tenants.table.type", { _: "Tipo" })}
        render={(record) => <TenantKindBadge record={record} />}
      />
      <DataTable.Col<TenantRecord>
        source="isActive"
        label={translate("savia.tenants.table.status", { _: "Estado" })}
        render={(record) => <TenantStatusBadge record={record} />}
      />
      <DataTable.Col<TenantRecord>
        label={translate("savia.tenants.table.actions", { _: "Acciones" })}
        render={(record) =>
          record.kind === "commercial" ? (
            <div className="flex items-center gap-2">
              {canOpenWorkspace && <TenantWorkspaceAction record={record} />}
              <EditButton iconOnly />
            </div>
          ) : null
        }
      />
    </DataTable>
  );
}

function TenantKindBadge({ record }: { record: TenantRecord }) {
  const translate = useTranslate();
  return (
    <Badge variant={record.kind === "platform" ? "outline" : "secondary"}>
      {record.kind === "platform"
        ? translate("savia.tenants.table.internal", { _: "Interno" })
        : translate("savia.tenants.table.commercial", { _: "Comercial" })}
    </Badge>
  );
}

function TenantStatusBadge({ record }: { record: TenantRecord }) {
  const translate = useTranslate();
  return (
    <Badge variant={record.isActive ? "default" : "secondary"}>
      {record.isActive
        ? translate("savia.tenants.table.active", { _: "Activo" })
        : translate("savia.tenants.table.inactive", { _: "Inactivo" })}
    </Badge>
  );
}

export function TenantCreate() {
  const translate = useTranslate();
  const [submissionError, setSubmissionError] =
    useState<TenantCreateSubmissionError>();
  const transferIdempotency = useRef(new Map<string, string>());
  const transform = (data: Record<string, unknown>) => {
    if (data.memberMode !== "existing") return data;
    const transfer = {
      operation: "tenant-transfer-create-v1",
      name: typeof data.name === "string" ? data.name.trim() : "",
      idSlug: normalizeTenantSlug(data.idSlug) ?? null,
      isActive: data.isActive ?? true,
      existingMember: {
        principalId: String(data.existingUserId ?? ""),
        role: data.existingRole ?? "tenant_admin",
      },
    };
    const signature = JSON.stringify(transfer);
    let key = transferIdempotency.current.get(signature);
    if (!key) {
      key = crypto.randomUUID();
      transferIdempotency.current.set(signature, key);
    }
    return {
      ...data,
      __tenantTransferIdempotencyKey: key,
    };
  };
  return (
    <Create
      title={translate("savia.tenants.newTenant", { _: "Nuevo tenant" })}
      redirect="edit"
      transform={transform}
      mutationOptions={{
        onMutate: () => setSubmissionError(undefined),
        onError: (error) => {
          const code = tenantMutationErrorCode(error);
          setSubmissionError({
            message: tenantCreateErrorMessage(error, code),
            field:
              code === "TENANT_TEMPORARY_PASSWORD_INVALID"
                ? temporaryPasswordSource
                : undefined,
          });
        },
      }}
    >
      <SimpleForm
        className="max-w-2xl"
        noValidate
        defaultValues={{
          isActive: true,
          memberMode: "new",
          existingRole: "tenant_admin",
        }}
      >
        <TenantFields />
        <InitialTenantUserFields submissionError={submissionError} />
      </SimpleForm>
    </Create>
  );
}

function SavedTenantAccessUrl() {
  const record = useRecordContext<TenantRecord>();
  if (record?.kind !== "commercial") return null;
  return (
    <div className="md:col-span-2">
      <TenantAccessUrl
        key={`${record.id}:${record.idSlug}`}
        slug={record.idSlug}
      />
    </div>
  );
}

function TenantCapacityEditor() {
  const record = useRecordContext<TenantRecord>();
  return (
    <TenantUserCapacity
      tenantId={record ? Number(record.id) : null}
      platformCanEdit
    />
  );
}

function TenantOfficeSettings() {
  const record = useRecordContext<TenantRecord>();
  const services = useAppServices();
  if (!record || record.kind !== "commercial") return null;
  return (
    <div className="md:col-span-2">
      <OfficeSettingsPanel
        key={record.id}
        tenantId={Number(record.id)}
        services={services}
      />
    </div>
  );
}

function TenantPagesSearchEditor() {
  const record = useRecordContext<TenantRecord>();
  const { apiClient } = useAppServices();
  if (record?.kind !== "commercial" || !record.isActive || !apiClient?.get)
    return null;
  return (
    <TenantPagesSearchSettingsPanel
      key={record.id}
      services={{ apiClient }}
      tenantId={Number(record.id)}
    />
  );
}

function TenantAuthenticationLinks() {
  const record = useRecordContext<TenantRecord>();
  if (record?.kind !== "commercial" || !record.isActive) return null;
  return <TenantSignInLinks tenantId={Number(record.id)} />;
}

function TenantApiKeysEditor() {
  const record = useRecordContext<TenantRecord>();
  const { apiClient } = useAppServices();
  if (record?.kind !== "commercial" || !record.isActive || !apiClient?.get)
    return null;
  return (
    <div className="md:col-span-2">
      <TenantApiKeysPanel
        key={record.id}
        api={apiClient}
        tenantId={Number(record.id)}
      />
    </div>
  );
}

function TenantMcpServersEditor() {
  const record = useRecordContext<TenantRecord>();
  const { apiClient } = useAppServices();
  if (record?.kind !== "commercial" || !record.isActive || !apiClient?.get)
    return null;
  return (
    <div className="md:col-span-2">
      <TenantMcpServersPanel
        key={record.id}
        api={apiClient}
        tenantId={Number(record.id)}
      />
    </div>
  );
}

const tenantSettingsResetOptions = { keepDirtyValues: true };

function TenantSettingsToolbar() {
  const record = useRecordContext<TenantRecord>();
  const [name, isActive] = useWatch({ name: ["name", "isActive"] });
  const patch = tenantSettingsPatch({ name, isActive }, record);
  return (
    <FormToolbar>
      <div className="flex flex-row justify-end gap-2">
        <CancelButton />
        <SaveButton disabled={Object.keys(patch).length === 0} />
      </div>
    </FormToolbar>
  );
}

function TenantEditSections() {
  const record = useRecordContext<TenantRecord>();
  const platformConsole = usePlatformConsole();
  const { save } = useSaveContext();
  const { apiClient } = useAppServices();
  const t = useMessages(tenantSettingsMessages);
  const [tab, setTab] = useState("general");
  const [visited, setVisited] = useState(() => new Set(["general"]));
  const commercial = record?.kind === "commercial";
  const hasApi = Boolean(apiClient?.get);
  const hasKeys = commercial && record?.isActive && hasApi;
  const activeTab =
    (tab !== "general" && !commercial) ||
    ((tab === "keys" || tab === "mcp") && !hasKeys) ||
    (tab === "configuration" && !hasApi)
      ? "general"
      : tab;
  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => {
        setTab(value);
        setVisited((current) => new Set([...current, value]));
      }}
      className="min-w-0 max-w-4xl gap-6"
    >
      <div className="min-w-0 overflow-x-auto border-b">
        <TabsList
          variant="line"
          aria-label={t("Tenant settings")}
          className="h-auto min-h-12 justify-start rounded-none px-0"
        >
          <TabsTrigger value="general" className="min-h-11 flex-none px-4">
            {t("General")}
          </TabsTrigger>
          {commercial ? (
            <TabsTrigger value="access" className="min-h-11 flex-none px-4">
              {t("Access")}
            </TabsTrigger>
          ) : null}
          {commercial && hasApi ? (
            <TabsTrigger
              value="configuration"
              className="min-h-11 flex-none px-4"
            >
              {t("Configuration")}
            </TabsTrigger>
          ) : null}
          {hasKeys ? (
            <TabsTrigger value="keys" className="min-h-11 flex-none px-4">
              {t("API keys")}
            </TabsTrigger>
          ) : null}
          {hasKeys ? (
            <TabsTrigger value="mcp" className="min-h-11 flex-none px-4">
              {t("MCP servers")}
            </TabsTrigger>
          ) : null}
        </TabsList>
      </div>
      <TabsContent
        value="general"
        forceMount
        className="grid gap-8 data-[state=inactive]:hidden"
      >
        <SimpleForm
          className="max-w-2xl"
          resetOptions={tenantSettingsResetOptions}
          toolbar={<TenantSettingsToolbar />}
          onSubmit={async (values: Partial<TenantRecord>) => {
            const patch = tenantSettingsPatch(values, record);
            if (Object.keys(patch).length > 0) return save?.(patch);
          }}
        >
          <ResourceEditSync resource="tenants" />
          <TenantFields />
        </SimpleForm>
        <div className="max-w-2xl border-t pt-6">
          <TenantCapacityEditor />
        </div>
      </TabsContent>
      {commercial ? (
        <TabsContent
          value="access"
          forceMount
          className="grid gap-6 data-[state=inactive]:hidden"
        >
          <header className="grid gap-2">
            <h2 className="text-lg font-semibold">{t("Access")}</h2>
            <p className="max-w-prose text-sm text-muted-foreground">
              {t("Manage access links and sign-in providers.")}
            </p>
          </header>
          <SavedTenantAccessUrl />
          <TenantAuthenticationLinks />
        </TabsContent>
      ) : null}
      {commercial && hasApi && visited.has("configuration") ? (
        <TabsContent
          value="configuration"
          forceMount
          className="grid gap-8 data-[state=inactive]:hidden"
        >
          <header className="grid gap-2">
            <h2 className="text-lg font-semibold">{t("Configuration")}</h2>
            <p className="max-w-prose text-sm text-muted-foreground">
              {t("Configure the tools available to this tenant.")}
            </p>
            {platformConsole && record.isActive && (
              <>
                <Button
                  asChild
                  variant="outline"
                  className="justify-self-start"
                >
                  <LinkBase
                    to={studioHref({ tenantId: record.id, view: "admin" })}
                  >
                    {t("Open tenant in Studio")}
                  </LinkBase>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  className="justify-self-start"
                >
                  <LinkBase to={saviaRequestHref(Number(record.id))}>
                    {t("Open Savia Request")}
                  </LinkBase>
                </Button>
              </>
            )}
          </header>
          <TenantOfficeSettings />
          <div className="border-t pt-6">
            <TenantPagesSearchEditor />
          </div>
        </TabsContent>
      ) : null}
      {hasKeys && visited.has("keys") ? (
        <TabsContent
          value="keys"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          <TenantApiKeysEditor />
        </TabsContent>
      ) : null}
      {hasKeys && visited.has("mcp") ? (
        <TabsContent
          value="mcp"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          <TenantMcpServersEditor />
        </TabsContent>
      ) : null}
    </Tabs>
  );
}

type TenantEditSubmissionError = {
  tenantId: string;
  message: keyof typeof tenantSettingsMessages;
};

function TenantEditBody({
  submissionError,
}: {
  submissionError?: TenantEditSubmissionError;
}) {
  const record = useRecordContext<TenantRecord>();
  const t = useMessages(tenantSettingsMessages);
  const createPath = useCreatePath();
  if (record?.kind === "platform") {
    const usersPath = createPath({ resource: "users", type: "list" });
    return (
      <div className="grid max-w-2xl justify-items-start gap-4">
        <p className="text-sm text-muted-foreground">
          {t(
            "This is Savia’s internal workspace. Its general settings are read-only.",
          )}
        </p>
        <Button asChild variant="outline">
          <LinkBase to={tenantUsersPath(usersPath, record.id)}>
            {t("View users")}
          </LinkBase>
        </Button>
      </div>
    );
  }
  return (
    <>
      {submissionError?.tenantId === String(record?.id) && (
        <Alert variant="destructive" className="max-w-4xl">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{t(submissionError.message)}</AlertDescription>
        </Alert>
      )}
      <TenantEditSections key={`settings:${record?.id}`} />
      <TenantCascadeDelete key={`delete:${record?.id}`} />
    </>
  );
}

function TenantCascadeDelete() {
  const record = useRecordContext<TenantRecord>();
  const { isFetching } = useEditContext();
  const { permissions, isPending } = usePermissions<AuthPermissions>();
  const translate = useTranslate();
  const t = useMessages(tenantSettingsMessages);
  const createPath = useCreatePath();
  const redirect = useRedirect();
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const [deleteTenant, { isPending: isDeleting }] = useDelete();
  const [isOpen, setIsOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deletionError, setDeletionError] =
    useState<keyof typeof tenantSettingsMessages>();
  const [deletionStatus, setDeletionStatus] = useState<TenantDeletionStatus>();
  const {
    isFetching: isVerifyingDeletionOutcome,
    refetch: verifyDeletionOutcome,
  } = useGetOne<TenantRecord>(
    "tenants",
    {
      id: record?.id,
      meta: tenantDeletionOutcomeMeta,
    },
    { enabled: false, retry: false },
  );

  useEffect(() => {
    if (
      !isOpen ||
      deletionStatus !== "unverified" ||
      record?.id === undefined ||
      isPending ||
      !permissions?.canManageIdentity
    )
      return;

    const tenantId = String(record.id);
    let active = true;
    void verifyDeletionOutcome()
      .then(({ data, error }) => {
        if (!active) return;
        if (
          isReadNotFound(error) &&
          tenantMutationErrorCode(error) === "TENANT_NOT_FOUND"
        ) {
          setIsOpen(false);
          setConfirmation("");
          setDeletionError(undefined);
          setDeletionStatus(undefined);
          void queryClient.invalidateQueries({
            queryKey: ["tenants", "getList"],
          });
          redirect("list", "tenants");
          return;
        }
        if (error) {
          if (isReadAccessDenied(error)) refresh();
          setDeletionStatus("unavailable");
          return;
        }
        if (
          !data ||
          String(data.id) !== tenantId ||
          typeof data.isActive !== "boolean"
        ) {
          setDeletionStatus("unavailable");
          return;
        }
        queryClient.setQueryData(["tenants", "getOne", { id: tenantId }], data);
        setConfirmation("");
        setDeletionError(undefined);
        setDeletionStatus(data.isActive ? "active" : "inactive");
      })
      .catch(() => {
        if (active) setDeletionStatus("unavailable");
      });

    return () => {
      active = false;
    };
  }, [
    deletionStatus,
    isPending,
    isOpen,
    permissions?.canManageIdentity,
    queryClient,
    record?.id,
    refresh,
    redirect,
    verifyDeletionOutcome,
  ]);

  if (
    !record ||
    record.kind !== "commercial" ||
    isPending ||
    !permissions?.canManageIdentity
  ) {
    return null;
  }

  const unresolved =
    deletionStatus === "unverified" || deletionStatus === "unavailable";
  const isChecking = isVerifyingDeletionOutcome;
  const canDelete =
    confirmation === record.name &&
    !isDeleting &&
    !isFetching &&
    !isVerifyingDeletionOutcome &&
    !unresolved;
  const close = () => {
    if (isDeleting) return;
    setIsOpen(false);
    setConfirmation("");
    if (!unresolved) {
      setDeletionError(undefined);
      setDeletionStatus(undefined);
    }
  };
  const handleDelete = () => {
    if (!canDelete) return;
    setDeletionError(undefined);
    setDeletionStatus(undefined);
    deleteTenant(
      "tenants",
      {
        id: record.id,
        previousData: record,
        meta: { cascade: true, confirmation },
      },
      {
        mutationMode: "pessimistic",
        onSuccess: () => {
          setIsOpen(false);
          redirect("list", "tenants");
        },
        onError: (error: unknown) => {
          const message = tenantCascadeDeleteErrorMessage(error);
          setDeletionError(message);
          if (message === tenantDeletionResultUnknown) {
            setDeletionStatus("unverified");
            return;
          }
          const code = tenantMutationErrorCode(error);
          if (code === "TENANT_CONFIRMATION_REQUIRED") setConfirmation("");
          const status =
            typeof error === "object" && error !== null && "status" in error
              ? error.status
              : undefined;
          const cleanupFailed =
            code === "TENANT_CLEANUP_UNAVAILABLE" ||
            code === "TENANT_REQUEST_CLEANUP_UNAVAILABLE" ||
            code === "TENANT_FILE_CLEANUP_UNAVAILABLE" ||
            code === "TENANT_AUTH_CLEANUP_UNAVAILABLE";
          if (cleanupFailed) setDeletionStatus("cleanup-failed");
          if (
            cleanupFailed ||
            code === "TENANT_CONFIRMATION_REQUIRED" ||
            status === 409
          ) {
            refresh();
          }
        },
      },
    );
  };

  return (
    <section className="mt-8 max-w-2xl border-t pt-6">
      <h2 className="text-lg font-semibold text-destructive">
        {t("Delete tenant and all its data")}
      </h2>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        {t(
          "Permanently removes this commercial tenant and its associated data. This action cannot be undone.",
        )}
      </p>
      <Button
        type="button"
        variant="destructive"
        className="mt-4 min-h-11"
        onClick={() => setIsOpen(true)}
      >
        <Trash2 className="size-4" aria-hidden="true" />
        {t("Delete tenant and all its data")}
      </Button>
      <Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Delete tenant and all its data")}</DialogTitle>
            <DialogDescription className="leading-relaxed break-words">
              {t(
                "Permanently removes this commercial tenant and its associated data. This action cannot be undone.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <label
              htmlFor="tenant-delete-confirmation"
              className="min-w-0 break-words text-sm"
            >
              {t("Type %{name} to confirm", { name: record.name })}
            </label>
            <Input
              id="tenant-delete-confirmation"
              autoComplete="off"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              disabled={isDeleting || isFetching || unresolved}
            />
          </div>
          {isChecking && unresolved && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Checking status…")}
            </p>
          )}
          {(deletionStatus === "active" || deletionStatus === "inactive") && (
            <p role="status" className="text-sm">
              {t(
                deletionStatus === "active"
                  ? "The tenant is still active."
                  : "The tenant is still inactive.",
              )}
            </p>
          )}
          {deletionError && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>
                <p>{t(deletionError)}</p>
                {deletionError === tenantDeletionResultUnknown && (
                  <>
                    <LinkBase
                      to={createPath({ resource: "tenants", type: "list" })}
                      target="_blank"
                      rel="noopener"
                      className="font-medium underline underline-offset-4"
                    >
                      {t("View tenants in a new tab")}
                    </LinkBase>
                    {deletionStatus === "unavailable" && (
                      <p>{t("Could not check the status. Try again.")}</p>
                    )}
                  </>
                )}
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={isDeleting}
            >
              {translate("ra.action.cancel", { _: "Cancelar" })}
            </Button>
            {unresolved && (
              <Button
                type="button"
                onClick={() => setDeletionStatus("unverified")}
                disabled={isChecking || deletionStatus !== "unavailable"}
              >
                {isChecking ? t("Checking status…") : t("Retry status check")}
              </Button>
            )}
            <Button
              type="button"
              variant="destructive"
              onClick={handleDelete}
              disabled={!canDelete}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              {isDeleting
                ? t("Deleting…")
                : deletionStatus === "active" ||
                    deletionStatus === "inactive" ||
                    deletionStatus === "cleanup-failed"
                  ? t("Retry deletion")
                  : t("Delete permanently")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function tenantSettingsPatch(
  { name, isActive }: Partial<TenantRecord>,
  previous?: TenantRecord,
) {
  const trimmedName = name?.trim();
  return {
    ...(trimmedName !== undefined && trimmedName !== previous?.name?.trim()
      ? { name: trimmedName }
      : {}),
    ...(isActive !== undefined && isActive !== previous?.isActive
      ? { isActive }
      : {}),
  };
}

function TenantEditTitle() {
  const translate = useTranslate();
  const record = useRecordContext<TenantRecord>();
  return record?.kind === "platform"
    ? record.name
    : translate("savia.tenants.editTenant", { _: "Editar tenant" });
}

export function TenantEdit() {
  const [submissionError, setSubmissionError] =
    useState<TenantEditSubmissionError>();
  return (
    <Edit
      title={<TenantEditTitle />}
      actions={false}
      mutationMode="pessimistic"
      mutationOptions={{
        onMutate: () => setSubmissionError(undefined),
        onError: (error, { id }) => {
          const status = error instanceof ApiClientError ? error.status : 0;
          setSubmissionError({
            tenantId: String(id),
            message:
              status >= 400 && status < 500 && status !== 408
                ? "Could not save the tenant. Review the information and try again."
                : "Savia could not confirm the save. Open the tenant in another tab to check the changes before retrying.",
          });
        },
      }}
    >
      <TenantEditBody submissionError={submissionError} />
    </Edit>
  );
}
