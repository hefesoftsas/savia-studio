import { FirstIntegration } from "./first-integration";
import { IntegrationButton } from "./integration-button";
import { IntegrationLibrary } from "./integration-library";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ApiClient } from "@/api/api-client";
import type { FlowSummary, RequestFlow, RequestRun } from "./types";
import { IntegrationGraph } from "./integration-graph";
import { IntegrationDashboard } from "./integration-dashboard";
import { IntegrationConnectors } from "./integration-connectors";
import { IntegrationForms } from "./integration-forms";
import { IntegrationRecords } from "./integration-records";
import { IntegrationWorkflow } from "./integration-workflow";
const sections = [
  "Conectores y API",
  "Workflows",
  "Registros",
  "Formularios",
  "Panel de integraciones",
  "Biblioteca",
] as const;
export function IntegrationPanel(props: {
  active?: boolean;
  flow: RequestFlow;
  flows: FlowSummary[];
  run: RequestRun | null;
  tenant: string;
  working: boolean;
  apiClient: ApiClient;
  onInstall: Parameters<typeof IntegrationLibrary>[0]["onAdd"];
  busy: boolean;
}) {
  const [section, setSection] = useState<(typeof sections)[number]>(
    sections[0],
  );
  const [destination, setDestination] = useState("");
  const active = props.active !== false;
  const [visited, setVisited] = useState(false);
  if (!active && !visited) return null;
  const showWorkflow =
    active && section === sections[1] && destination !== "source";
  return (
    <section hidden={!active} className="[&[hidden]]:hidden grid min-w-0 gap-4">
      <div
        className="grid min-w-0 grid-cols-2 gap-x-2 border-b sm:grid-cols-3 lg:flex lg:flex-wrap max-sm:[&_button]:h-auto max-sm:[&_button]:min-h-11 max-sm:[&_button]:whitespace-normal max-sm:[&_button]:px-2 max-sm:[&_button]:text-xs"
        role="group"
        aria-label="Herramientas de integración"
      >
        {sections.map((label) => (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="relative h-10 justify-center rounded-none border-b-2 border-transparent! px-3 text-muted-foreground hover:bg-muted/50 hover:text-foreground aria-pressed:border-primary! aria-pressed:bg-transparent aria-pressed:font-semibold aria-pressed:text-primary"
            aria-pressed={section === label && !destination}
            key={label}
            onClick={() => {
              setDestination("");
              if (label === sections[1]) setVisited(true);
              setSection(label);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {active && !destination && section === sections[0] && (
        <FirstIntegration
          disabled={props.busy}
          conflict={["status", "demoOrder"].some(
            (key) =>
              Object.hasOwn(props.flow.input, key) ||
              props.flow.variables.some((v) => v.key === key) ||
              props.flow.steps.some((s) =>
                s.outputs?.some((o) => o.key === key),
              ),
          )}
          onConfirm={(steps) => props.onInstall(steps, [])}
        />
      )}
      <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
        Usar esta solicitud en
        <select
          aria-label="Destino de la integración"
          className="min-w-0 max-w-full rounded-md border bg-background p-2 font-normal"
          value={destination}
          onChange={(e) => {
            const next = e.target.value;
            setDestination(next);
            setSection(
              next === "form"
                ? sections[3]
                : next === "flow" || next === "source"
                  ? sections[1]
                  : sections[0],
            );
            if (next === "flow") setVisited(true);
          }}
        >
          <option value="">Elegir destino</option>
          <option value="form">Formulario</option>
          <option value="button">Botón de registro o tabla</option>
          <option value="employee">Empleado virtual</option>
          <option value="flow">Nodo de Savia Flows</option>
          <option value="source">Fuente de datos sincronizada</option>
        </select>
      </label>
      {props.working && section !== sections[5] && (
        <p className="text-sm text-muted-foreground">
          Guarda los cambios y espera a que termine la operación actual.
        </p>
      )}
      {visited && (
        <div hidden={!showWorkflow}>
          {" "}
          <div className="grid gap-4">
            <IntegrationGraph
              visible={showWorkflow}
              key={props.tenant + ":" + props.flow.id}
              {...props}
            />
            <div className="grid gap-2 border-t pt-3">
              <p className="text-sm">
                Para empezar con un evento, una programación o una
                sincronización de registros, usa el asistente de configuración.
              </p>
              <IntegrationWorkflow {...props} />
            </div>
          </div>
        </div>
      )}
      {!active || showWorkflow ? null : section === sections[0] ? (
        destination === "button" ? (
          <IntegrationButton {...props} />
        ) : (
          <IntegrationConnectors
            key={destination}
            {...props}
            employeeSetup={destination === "employee"}
          />
        )
      ) : destination === "source" ? (
        <IntegrationWorkflow {...props} scheduledSource />
      ) : section === sections[2] ? (
        <IntegrationRecords {...props} />
      ) : section === sections[3] ? (
        <IntegrationForms {...props} />
      ) : section === sections[4] ? (
        <IntegrationDashboard {...props} />
      ) : (
        <IntegrationLibrary
          flow={props.flow}
          working={props.busy}
          onAdd={props.onInstall}
        />
      )}
    </section>
  );
}
