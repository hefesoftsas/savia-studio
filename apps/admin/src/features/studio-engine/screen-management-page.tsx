import { Suspense, type ReactNode } from "react";
import { GripVertical, Table2 } from "lucide-react";
import { useMessages } from "@/i18n/core";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import type { StudioObject } from "@savia/studio-shared/record-runtime";
import type { ScreenMenuLayout } from "@savia/studio-shared/screen-menu-layout";
import { studioScreenActionMessages } from "@/i18n/locales/studio-screen-actions";
import { StudioHelpTooltip } from "./studio-help-tooltip";
import { Loading } from "./record-editor-surface";
import { ScreenManager, ScreenMenuReorder } from "./lazy-studio-panels";
import "./screen-management-page.css";

const messages = { ...studioWorkspaceMessages, ...studioScreenActionMessages };

export default function ScreenManagementPage({
  view,
  selected,
  object,
  objects,
  designerObjects,
  screensTab,
  selectTab,
  navigate,
  resolvedMenuLayout,
  saveMenuLayout,
  replaceScreenCatalog,
  onSave,
}: {
  view: "screens" | "remove-screen" | "screen-settings";
  selected: string;
  object: StudioObject;
  objects: StudioObject[];
  designerObjects: StudioObject[];
  screensTab: "menu" | "screens";
  selectTab: (tab: string) => void;
  navigate: (
    name: string,
    next: string,
    extra?: Record<string, string>,
  ) => void;
  resolvedMenuLayout: ScreenMenuLayout;
  saveMenuLayout: (layout: ScreenMenuLayout) => Promise<void>;
  replaceScreenCatalog: (catalog: { data: StudioObject[] }) => Promise<void>;
  onSave: (updated: StudioObject) => Promise<boolean>;
}) {
  const t = useMessages(messages);
  const removeScreen =
    view === "remove-screen"
      ? objects.find((item) => item.name === selected)
      : undefined;

  async function handleSaved(updated: StudioObject) {
    if (!(await onSave(updated))) return;
    if (updated.config.studio?.screen?.hidden && selected === updated.name) {
      const next = objects.find(
        (candidate) =>
          candidate.name !== updated.name &&
          !candidate.config.studio?.screen?.hidden,
      );
      navigate(
        next?.name ?? updated.name,
        view === "screen-settings" ? "admin" : next ? "records" : "designer",
      );
    } else if (view === "remove-screen") {
      navigate(object.name, "screens", { tab: "screens" });
    }
  }

  const screens = (
    <div className="savia-surface-card screen-manager-shell">
      <Suspense fallback={<Loading />}>
        <ScreenManager
          variant={view === "screen-settings" ? "detail" : "table"}
          objects={
            removeScreen
              ? [removeScreen]
              : view === "screen-settings"
                ? [object]
                : objects
          }
          initialRemoval={removeScreen?.name}
          onCatalogRefreshed={replaceScreenCatalog}
          onCancel={() =>
            navigate(
              object.name,
              view === "screen-settings" ? "admin-screen" : "screens",
              view === "remove-screen" ? { tab: "screens" } : undefined,
            )
          }
          onSaved={handleSaved}
        />
      </Suspense>
    </div>
  );
  return (
    <div className="screens-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{t("Tu negocio")}</p>
          <div className="page-heading-title-row">
            <h1>
              {removeScreen
                ? t("Eliminar pantalla · %{value0}", {
                    value0: removeScreen.label,
                  })
                : view === "screen-settings"
                  ? t("Presentación")
                  : t("Gestionar pantallas")}
            </h1>
            {view !== "screen-settings" ? (
              <StudioHelpTooltip label={t("Ayuda sobre gestionar pantallas")}>
                {t(
                  "Reordena el menú de Tu negocio, crea secciones, activa u oculta pantallas y configura cómo se abren sus formularios.",
                )}
              </StudioHelpTooltip>
            ) : null}
          </div>
        </div>
        {view === "screen-settings" ? (
          <select
            aria-label={t("Pantalla a configurar")}
            className="select-input screen-presentation-picker"
            disabled={!objects.length}
            value={selected}
            onChange={(event) =>
              navigate(event.target.value, "screen-settings")
            }
          >
            {designerObjects.map((item) => (
              <option key={item.name} value={item.name}>
                {item.label}
                {item.config.studio?.screen?.hidden ? t(" · Oculta") : ""}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {view === "screens" ? (
        <ScreenManagementTabs
          value={screensTab}
          onChange={selectTab}
          menu={
            <Suspense fallback={<Loading />}>
              <ScreenMenuReorder
                className="screen-manager-menu-reorder"
                objects={objects}
                menuLayout={resolvedMenuLayout}
                onMenuLayoutChange={saveMenuLayout}
              />
            </Suspense>
          }
          screens={screens}
        />
      ) : (
        screens
      )}
    </div>
  );
}
function ScreenManagementTabs({
  value,
  onChange,
  menu,
  screens,
}: {
  value: "menu" | "screens";
  onChange: (tab: string) => void;
  menu: ReactNode;
  screens: ReactNode;
}) {
  const t = useMessages(studioWorkspaceMessages);
  return (
    <Tabs value={value} onValueChange={onChange} className="w-full space-y-4">
      <TabsList className="bg-muted/70 p-1 rounded-xl h-10">
        <TabsTrigger
          value="menu"
          className="gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs transition-all"
        >
          <GripVertical className="size-3.5" aria-hidden="true" />
          {t("Orden del menú")}
        </TabsTrigger>
        <TabsTrigger
          value="screens"
          className="gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs transition-all"
        >
          <Table2 className="size-3.5" aria-hidden="true" />
          {t("Pantallas")}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="menu" className="m-0 focus-visible:outline-none">
        {menu}
      </TabsContent>

      <TabsContent value="screens" className="m-0 focus-visible:outline-none">
        {screens}
      </TabsContent>
    </Tabs>
  );
}
