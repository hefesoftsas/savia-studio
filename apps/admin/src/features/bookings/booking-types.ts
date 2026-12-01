import { z } from "zod";

export type Period = { day: number; start: string; end: string };
export type Exception = {
  date: string;
  periods: Array<{ start: string; end: string }>;
};
export type Professional = {
  id: string;
  principalId: string;
  enabled: boolean;
  weekly: Period[];
  exceptions: Exception[];
};
export type Service = {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  bufferMinutes: number;
  enabled: boolean;
  professionalIds: string[];
};
export type Settings = {
  version: number;
  enabled: boolean;
  published: boolean;
  title: string;
  description: string;
  timeZone: string;
  leadMinutes: number;
  horizonDays: number;
  cancellationMinutes: number;
  reminderMinutes: number;
  conferenceProvider?: "automatic" | "jitsi";
  services: Service[];
  professionals: Professional[];
};
export type Candidate = { principalId: string; displayName: string };

export type BookingLinkScope =
  { kind: "team" } | { kind: "professional"; professionalId: string };

export type BookingPublicLink = {
  id: string;
  scope: BookingLinkScope;
  serviceId: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  dailyLimit: number;
  version: number;
  publicUrl: string;
  shortUrl?: string | null;
};

export const publicBookingSlotSchema = z.object({
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
});
export const publicBookingReservationSchema = publicBookingSlotSchema.extend({
  status: z.enum(["confirmed", "cancelled"]),
  conference: z
    .object({
      provider: z.enum(["google_meet", "teams", "jitsi", "zoom"]).nullable(),
      joinUrl: z.string().nullable(),
      status: z.enum(["ready", "pending", "unsupported", "failed"]),
    })
    .nullish(),
});
export const bookingTimeZoneSchema = z.string().refine((timeZone) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
});
export type PublicBookingSlot = z.infer<typeof publicBookingSlotSchema>;
export type BookingSelection = {
  professionalId: string;
  serviceId: string;
  slot: PublicBookingSlot;
  displayTimeZone: string;
};
