import type { WhatsappQueueScope } from "./queue";
import { cleanupChannelState } from "./channel-cleanup";
import { deliverChannelActionResults } from "./action-results";
import { deliverChannelActionProgress } from "./action-progress";
import { createActionProgressPump } from "./progress-pump";
import {
  createChannelOperationAdapter,
  type ChannelOperationDependencies,
} from "../assistant/operation-adapter";
import { processChannelActions } from "./action-jobs";
import { WhatsappChannelRepository } from "./channel-repository";
import {
  prepareFailedQuoteReply,
  createRoutedWhatsappGenerator,
} from "./channel-runtime";
import { CompanionService } from "../companion/service";
import { whatsappIntakeContributions } from "@savia/release-catalog/whatsapp";
import {
  sendNativeMessage,
  sendReadIndicator,
  defaultNativeConfiguration,
} from "./native";
import { createWhatsappMediaInput } from "./media-input";
import {
  createWhatsappNangoClient,
  type WhatsappNangoConfiguration,
} from "./nango";
import { createWhatsappProviderRegistry } from "./providers";
import type { WhatsappRouteDependencies } from "../routes/whatsapp";
import { WhatsappInboundRepository } from "./inbound-repository";
import { drainWhatsappInbox, processWhatsappInbox } from "./inbound-processor";
import { createWhatsappAssistant, sendWhatsappReply } from "./assistant";
import { VirtualEmployeesRepository } from "../assistant/virtual-employees";
import {
  companionInferenceAvailable,
  companionInferenceModel,
} from "../companion-runner/inference";
import { companionVisionCapability } from "../companion-runner/routes";
import { createRunnerTranscription } from "../companion-runner/transcription";
import { createWhatsappPdfRunner } from "../companion-runner/whatsapp-pdf";
import { retrieveRelevantChunks, type RagEnvironment } from "../assistant/rag";
import type { AssistantConfigurationRepository } from "../assistant/configuration";
import { createWhatsappQuotePresentationFactory } from "./quote-presentation";

export type WhatsappSecrets = {
  WHATSAPP_PROCESSING_MODE?: string;
  WHATSAPP_META_APP_SECRET?: string;
  WHATSAPP_WEBHOOK_VERIFY_TOKEN?: string;
  NANGO_BASE_URL?: string;
  NANGO_CONNECT_URL?: string;
  NANGO_API_KEY?: string;
  NANGO_WHATSAPP_INTEGRATION_ID?: string;
  SAVIA_PUBLIC_ORIGIN?: string;
};

export function whatsappWebhookSettings(
  environment: WhatsappSecrets & { DB: D1Database },
) {
  return {
    repository: new WhatsappInboundRepository(environment.DB),
    appSecret: environment.WHATSAPP_META_APP_SECRET?.trim(),
    verifyToken: environment.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim(),
    deferProcessing: environment.WHATSAPP_PROCESSING_MODE === "scheduled",
  };
}

export function whatsappInboundFromEnvironment(
  environment: WhatsappSecrets & {
    DB: D1Database;
    DOCUMENTS: R2Bucket;
    COMPANION_STT_MODEL?: string;
  },
  configuration: AssistantConfigurationRepository,
  channelOptions?: Omit<ChannelOperationDependencies, "repository">,
) {
  const webhook = whatsappWebhookSettings(environment);
  const { repository } = webhook;
  const nango = createWhatsappNangoClient(
    whatsappNangoConfigurationFromEnvironment(environment),
  );
  const channelRepository = new WhatsappChannelRepository(environment.DB);
  const progressPumps = new Map<
    string,
    ReturnType<typeof createActionProgressPump>
  >();
  const resolveBinding = async (connectionId: string, tenantId: number) => {
    const row = await environment.DB.prepare(
      "SELECT phone_number_id,waba_id FROM tenant_whatsapp_connections WHERE id=? AND tenant_id=?",
    )
      .bind(connectionId, tenantId)
      .first<{ phone_number_id: string; waba_id: string }>();
    return row
      ? repository.resolve(row.phone_number_id, row.waba_id)
      : undefined;
  };
  const sendProgress = (
    binding: import("./inbound-contracts").WhatsappAssistantBinding,
    text: string,
    phone: string,
  ) => sendWhatsappReply(nango, binding, text, phone);
  const employees = new VirtualEmployeesRepository(environment.DB);
  const resolveCompanionModel = async (principalId: string) =>
    (await companionInferenceAvailable(environment.DB, principalId))
      ? companionInferenceModel(environment.DB, principalId, {
          reasoningEffort: "low",
        })
      : undefined;
  const productionQuotePresentation = createWhatsappQuotePresentationFactory({
    repository: channelRepository,
    configuration,
    employees,
    resolveCompanionModel,
    resolveBinding,
    publicOrigin: environment.SAVIA_PUBLIC_ORIGIN,
    notifyProgress: (action) => progressPumps.get(action.id)?.notify(),
  });
  const operations = channelOptions
    ? createChannelOperationAdapter({
        ...channelOptions,
        repository: channelRepository,
        quotePresentation:
          channelOptions.quotePresentation ?? productionQuotePresentation,
        onActionProgress: (action) => progressPumps.get(action.id)?.notify(),
      })
    : undefined;
  const humanSupportContact = async (
    binding: import("./inbound-contracts").WhatsappAssistantBinding,
  ) => {
    try {
      return (
        (
          await channelRepository.settings(
            binding.tenantId,
            binding.connectionId,
          )
        )?.config.humanSupportContact ?? ""
      );
    } catch {
      return "";
    }
  };
  const generate = createWhatsappAssistant({
    humanSupportContact,
    quoteFailureReply: (binding, input) =>
      prepareFailedQuoteReply(channelRepository, binding, input),
    ...(operations ? { capabilities: operations.capabilities } : {}),
    configuration,
    resolveCompanionModel,
    canReadCompanionImages: (principalId) =>
      companionInferenceAvailable(
        environment.DB,
        principalId,
        companionVisionCapability,
      ),
    prepareInput: createWhatsappMediaInput(
      nango,
      environment.DOCUMENTS,
      new CompanionService({
        sttModel: environment.COMPANION_STT_MODEL,
        executeTranscription: createRunnerTranscription(
          environment.DB,
          environment.DOCUMENTS,
        ),
      }),
      createWhatsappPdfRunner(environment.DB, environment.DOCUMENTS),
    ),
    employees,
    knowledge: (employeeId, query) =>
      retrieveRelevantChunks(
        environment as RagEnvironment,
        employeeId,
        query,
        4,
      ),
  });
  const routed = createRoutedWhatsappGenerator(channelRepository, generate);
  return {
    ...webhook,
    processActions: async (scope?: WhatsappQueueScope, dispatch = true) => {
      if (!operations?.actions)
        return { completed: 0, uncertain: 0, processed: 0, delivered: 0 };
      if (!scope) await cleanupChannelState(channelRepository);
      let delivered = 0;
      const deliverResults = async () => {
        await deliverChannelActionProgress(
          channelRepository,
          resolveBinding,
          sendProgress,
          scope,
        );
        const result = await deliverChannelActionResults(
          channelRepository,
          async (connectionId, tenantId) => {
            const row = await environment.DB.prepare(
              "SELECT phone_number_id,waba_id FROM tenant_whatsapp_connections WHERE id=? AND tenant_id=?",
            )
              .bind(connectionId, tenantId)
              .first<{ phone_number_id: string; waba_id: string }>();
            return row
              ? repository.resolve(row.phone_number_id, row.waba_id)
              : undefined;
          },
          (binding, text, phone) =>
            sendWhatsappReply(nango, binding, text, phone),
          scope,
        );
        delivered += result.delivered;
      };
      // A completed action from an earlier tick must not wait behind a new
      // provider job. Deliver it before dispatching queued work, then after
      // each job so a slow later action cannot hold its result.
      await deliverResults();
      if (!dispatch)
        return { completed: 0, uncertain: 0, processed: 0, delivered };
      const report = await processChannelActions(
        operations.actions,
        async (action) => {
          const row = await environment.DB.prepare(
            "SELECT phone_number_id,waba_id FROM tenant_whatsapp_connections WHERE id=? AND tenant_id=?",
          )
            .bind(
              action.session.access.connectionId,
              action.session.access.tenantId,
            )
            .first<{ phone_number_id: string; waba_id: string }>();
          const binding = row
            ? await repository.resolve(row.phone_number_id, row.waba_id)
            : null;
          if (
            !binding ||
            !binding.allowedContacts.includes(action.session.access.contact)
          )
            throw new Error("CHANNEL_BINDING_REVOKED");
          const actionScope = {
            connectionId: action.session.access.connectionId,
            contact: action.session.access.contact,
          };
          const pump = createActionProgressPump(async () => {
            const result = await deliverChannelActionProgress(
              channelRepository,
              resolveBinding,
              sendProgress,
              actionScope,
            );
            return result.delivered > 0;
          });
          progressPumps.set(action.id, pump);
          try {
            return await operations.execute(binding, action);
          } finally {
            await pump.drain();
            progressPumps.delete(action.id);
          }
        },
        scope ? 1 : 3,
        deliverResults,
        scope,
      );
      return { ...report, delivered };
    },
    process: async (options?: {
      scheduled?: boolean;
      scope?: WhatsappQueueScope;
    }) => {
      const processingDependencies = {
        recoveryReply: routed.recoveryReply,
        generate: routed.generate,
        authorizeReply: routed.authorizeReply,
        completionStatements: routed.completionStatements,
        afterReply: routed.afterReply,
        indicator: async (binding, messageId) => {
          if (binding.native?.readReceipts || binding.native?.typingIndicator)
            await sendReadIndicator(
              nango,
              binding,
              messageId,
              Boolean(binding.native.typingIndicator),
            );
        },
        send: (binding, text, contactPhone, input) =>
          typeof text === "string"
            ? sendWhatsappReply(nango, binding, text, contactPhone)
            : sendNativeMessage(
                nango,
                binding,
                text,
                binding.native ?? defaultNativeConfiguration,
                contactPhone,
                async () => {
                  const current = await repository.resolve(
                    binding.connection.phoneNumberId!,
                    binding.connection.wabaId!,
                  );
                  if (
                    !current ||
                    current.tenantId !== binding.tenantId ||
                    current.connectionId !== binding.connectionId ||
                    current.employeeId !== binding.employeeId ||
                    current.ownerPrincipalId !== binding.ownerPrincipalId ||
                    JSON.stringify(current.native) !==
                      JSON.stringify(binding.native) ||
                    !current.allowedContacts.includes(
                      contactPhone.replace(/\D/g, ""),
                    ) ||
                    !input ||
                    !(await repository.isWithinReplyWindow(input))
                  )
                    throw new Error("WHATSAPP_NATIVE_DISPATCH_REVOKED");
                },
              ),
      } satisfies import("./inbound-contracts").WhatsappInboundDependencies;
      return options?.scope
        ? processWhatsappInbox(
            repository,
            processingDependencies,
            1,
            options.scope,
          )
        : options?.scheduled
          ? drainWhatsappInbox(repository, processingDependencies)
          : processWhatsappInbox(repository, processingDependencies, 5);
    },
  };
}

export function whatsappNangoConfigurationFromEnvironment(
  environment: WhatsappSecrets,
): WhatsappNangoConfiguration {
  return {
    baseUrl: environment.NANGO_BASE_URL,
    connectUrl: environment.NANGO_CONNECT_URL,
    apiKey: environment.NANGO_API_KEY,
    whatsappIntegrationId: environment.NANGO_WHATSAPP_INTEGRATION_ID,
  };
}

export function whatsappRoutesFromEnvironment(
  environment: WhatsappSecrets,
): WhatsappRouteDependencies {
  const configuration = whatsappNangoConfigurationFromEnvironment(environment);
  return {
    nango: createWhatsappNangoClient(configuration),
    provider: createWhatsappProviderRegistry(configuration),
    nativeContributions: whatsappIntakeContributions.map(
      ({ flowJson, pluginId, solutionId, bundleId, title }) => ({
        flowJson,
        pluginId,
        solutionId,
        bundleId,
        title,
      }),
    ),
  };
}
