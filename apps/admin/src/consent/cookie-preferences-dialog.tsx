import "@/i18n/locales/cookie-preferences";
import type { Dispatch, SetStateAction } from "react";
import { useTranslate } from "ra-core";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { OptionalCookieCategory } from "./cookie-consent-storage";

type Choices = Record<OptionalCookieCategory, boolean>;

export default function CookiePreferencesDialog({
  preferencesOpen,
  setPreferencesOpen,
  preferencesLabel,
  optional,
  setOptional,
  record,
}: {
  preferencesOpen: boolean;
  setPreferencesOpen: (open: boolean) => void;
  preferencesLabel: string;
  optional: Choices;
  setOptional: Dispatch<SetStateAction<Choices>>;
  record: (choices: Choices) => void;
}) {
  const translate = useTranslate();
  return (
    <Dialog open={preferencesOpen} onOpenChange={setPreferencesOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{preferencesLabel}</DialogTitle>
          <DialogDescription>
            {translate("savia.consent.preferencesHint", {
              _: "Elige qué cookies no esenciales permites.",
            })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">
                {translate("savia.consent.categoryEssential", {
                  _: "Cookies esenciales",
                })}
              </p>
              <p className="text-xs text-muted-foreground">
                {translate("savia.consent.categoryEssentialHint", {
                  _: "Necesarias para iniciar sesión y navegar. Siempre activas.",
                })}
              </p>
            </div>
            <Switch checked disabled aria-readonly="true" />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label
                htmlFor="cookie-consent-analytics"
                className="text-sm font-medium"
              >
                {translate("savia.consent.categoryAnalytics", {
                  _: "Cookies analíticas",
                })}
              </Label>
              <p className="text-xs text-muted-foreground">
                {translate("savia.consent.categoryAnalyticsHint", {
                  _: "Nos ayudan a entender cómo se usa la plataforma.",
                })}
              </p>
            </div>
            <Switch
              id="cookie-consent-analytics"
              checked={optional.analytics}
              onCheckedChange={(checked) =>
                setOptional((current) => ({
                  ...current,
                  analytics: checked === true,
                }))
              }
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label
                htmlFor="cookie-consent-marketing"
                className="text-sm font-medium"
              >
                {translate("savia.consent.categoryMarketing", {
                  _: "Cookies de marketing",
                })}
              </Label>
              <p className="text-xs text-muted-foreground">
                {translate("savia.consent.categoryMarketingHint", {
                  _: "Se usan para campañas y contenido personalizado.",
                })}
              </p>
            </div>
            <Switch
              id="cookie-consent-marketing"
              checked={optional.marketing}
              onCheckedChange={(checked) =>
                setOptional((current) => ({
                  ...current,
                  marketing: checked === true,
                }))
              }
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setPreferencesOpen(false)}
          >
            {translate("savia.consent.cancel", { _: "Cancelar" })}
          </Button>
          <Button type="button" onClick={() => record(optional)}>
            {translate("savia.consent.save", { _: "Guardar preferencias" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
