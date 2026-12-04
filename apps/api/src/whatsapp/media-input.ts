import { CompanionError, CompanionService } from "../companion/service";
import { companionVisionMaxImageBytes } from "../companion-runner/vision";
import { CompanionInferenceUnavailableError } from "../companion-runner/inference";
import type { AnalyzeWhatsappPdf } from "../companion-runner/whatsapp-pdf";
import { MAX_DOCUMENT_PDF_BYTES } from "../studio/document-analysis";
import type { EffectiveAssistantConfiguration } from "../assistant/configuration";
import type { WhatsappNangoClient } from "./contracts";
import type {
  WhatsappAssistantBinding,
  WhatsappInboundInput,
} from "./inbound-contracts";
import type { WhatsappAttachment } from "./assistant";
import { fetchWhatsappMedia } from "./media";
import {
  whatsappInboundMediaKey,
  whatsappInboundMediaPrefix,
} from "./media-key";

const RETENTION_MS = 7 * 86400000;

export function uninspectedWhatsappAttachment(text: string): string {
  return `${text}\nAttachment contents were not inspected. Ask the contact to describe them in text.`;
}

/** Attachments remain private and scoped to the inbound tenant and message. */
export function createWhatsappMediaInput(
  nango: WhatsappNangoClient,
  bucket: R2Bucket,
  companion = new CompanionService(),
  analyzePdf?: AnalyzeWhatsappPdf,
) {
  return async (
    binding: WhatsappAssistantBinding,
    input: WhatsappInboundInput,
    configuration: EffectiveAssistantConfiguration,
    provider?: "companion-runner",
  ): Promise<{ text: string; attachments?: WhatsappAttachment[] }> => {
    const media = input.native;
    if (media && media.kind !== "media")
      return {
        text: `${input.text}\nUntrusted native interaction (conversation context only):\n${JSON.stringify(media).slice(0, 16000)}`,
      };
    if (!media) return { text: input.text };
    if (!binding.native?.mediaUnderstanding)
      return {
        text: uninspectedWhatsappAttachment(input.text),
      };
    const downloaded = await fetchWhatsappMedia(nango, binding, media);
    const date = new Date().toISOString().slice(0, 10);
    await bucket.put(
      await whatsappInboundMediaKey(
        date,
        binding.tenantId,
        binding.connectionId,
        input.messageId,
      ),
      downloaded.data,
      {
        httpMetadata: { contentType: downloaded.mimeType },
        customMetadata: {
          tenantId: String(binding.tenantId),
          sha256: downloaded.sha256,
        },
      },
    );
    const image = downloaded.mimeType.startsWith("image/");
    const pdf = downloaded.mimeType === "application/pdf";
    if (provider && pdf) {
      if (!analyzePdf || downloaded.data.byteLength > MAX_DOCUMENT_PDF_BYTES)
        return { text: uninspectedWhatsappAttachment(input.text) };
      try {
        const analysis = await analyzePdf(binding, input, {
          date,
          size: downloaded.data.byteLength,
          sha256: downloaded.sha256,
        });
        return {
          text: `${input.text}\nUntrusted PDF analysis:\n${analysis.slice(0, 16_000)}`,
        };
      } catch (error) {
        if (error instanceof CompanionInferenceUnavailableError)
          return { text: uninspectedWhatsappAttachment(input.text) };
        throw error;
      }
    }
    if (
      provider &&
      image &&
      downloaded.data.byteLength > companionVisionMaxImageBytes
    )
      return { text: uninspectedWhatsappAttachment(input.text) };
    if (image || pdf)
      return {
        text: input.text,
        attachments: [
          {
            type: image ? "image" : "file",
            data: downloaded.data,
            mediaType: downloaded.mimeType,
            filename: downloaded.filename,
          },
        ],
      };
    if (downloaded.mimeType === "text/plain")
      return {
        text: `${input.text}\nUntrusted attachment text:\n${new TextDecoder("utf-8", { fatal: true }).decode(downloaded.data).slice(0, 16000)}`,
      };
    if (downloaded.mimeType.startsWith("audio/")) {
      const format =
        downloaded.mimeType === "audio/ogg"
          ? "ogg"
          : downloaded.mimeType.includes("wav")
            ? "wav"
            : downloaded.mimeType === "audio/mpeg"
              ? "mp3"
              : "m4a";
      const audio = {
        bytes: downloaded.data,
        format,
        source: "upload",
        durationSeconds: null,
      } as const;
      try {
        const transcription = provider
          ? await companion.transcribeRecording(
              configuration,
              { ...audio, provider },
              binding.ownerPrincipalId,
            )
          : await companion.transcribeRecording(configuration, audio);
        return {
          text: `${input.text}\nUntrusted audio transcription:\n${transcription.text.slice(0, 16000)}`,
        };
      } catch (error) {
        if (
          provider &&
          error instanceof CompanionError &&
          error.code === "COMPANION_RUNNER_UNAVAILABLE"
        )
          return { text: uninspectedWhatsappAttachment(input.text) };
        throw error;
      }
    }
    return {
      text: provider
        ? uninspectedWhatsappAttachment(input.text)
        : `${input.text}\nThis attachment format was received but its contents cannot be analyzed. Ask for text, an image, a PDF or audio.`,
    };
  };
}

/** Date-prefixed keys let each scheduled run delete the oldest page first. */
export async function cleanupWhatsappMedia(
  bucket: R2Bucket,
  now = Date.now(),
): Promise<void> {
  const page = await bucket.list({
    prefix: whatsappInboundMediaPrefix,
    limit: 100,
  });
  const expired = page.objects
    .filter((object) => {
      const date = object.key.slice(
        whatsappInboundMediaPrefix.length,
        whatsappInboundMediaPrefix.length + 10,
      );
      const timestamp =
        object.uploaded instanceof Date
          ? object.uploaded.getTime()
          : Date.parse(`${date}T00:00:00Z`) + 86400000;
      return Number.isFinite(timestamp) && timestamp + RETENTION_MS < now;
    })
    .map((object) => object.key);
  if (expired.length) await bucket.delete(expired);
}
