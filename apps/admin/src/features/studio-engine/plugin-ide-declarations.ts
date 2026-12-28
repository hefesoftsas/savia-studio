/** Ambient globals supplied by the IDE's self-contained React bundle. */
export const pluginIdeDeclarations = `
declare namespace JSX { interface IntrinsicElements { [element: string]: any; } }
declare const React: {
  createElement: any;
  Fragment: any;
  useState<T>(initial: T | (() => T)): [T, (value: T | ((current: T) => T)) => void];
  useEffect(effect: () => void | (() => void), dependencies?: readonly unknown[]): void;
  useMemo<T>(factory: () => T, dependencies: readonly unknown[]): T;
  useCallback<T extends Function>(callback: T, dependencies: readonly unknown[]): T;
  useRef<T>(initial: T): { current: T };
};
declare function createRoot(element: Element): { render(node: any): void; unmount(): void };
declare namespace SaviaPluginUI {
  type WizardStep = { id: string; title: string; description?: string };
  type WizardStepsProps = {
    steps: readonly WizardStep[];
    activeIndex: number;
    onStepChange: (index: number) => void;
    label: string;
    busy?: boolean;
  };
  function WizardSteps(props: WizardStepsProps): any;
  function Wizard(props: Omit<WizardStepsProps, "label"> & {
    label?: string;
    children?: any;
    finish: any;
    nextDisabled?: boolean;
    nextButtonRef?: { current: HTMLButtonElement | null };
  }): any;
  function PluginLocaleProvider(props: { locale: "es" | "en" | "pt"; children?: any }): any;
}
declare module "@savia/plugin-ui/wizard" {
  export const Wizard: typeof SaviaPluginUI.Wizard;
  export const WizardSteps: typeof SaviaPluginUI.WizardSteps;
  export type WizardStep = SaviaPluginUI.WizardStep;
  export type WizardStepsProps = SaviaPluginUI.WizardStepsProps;
  export type WizardProps = Parameters<typeof Wizard>[0];
}
`;
