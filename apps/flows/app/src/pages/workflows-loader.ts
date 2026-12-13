// Share only code. Each mount still reads the current organization.
function pageLoader<T>(load: () => Promise<T>) {
  let request: Promise<T> | undefined;
  let loaded: T | undefined;
  return {
    load() {
      return (request ??= load().then(
        (module) => (loaded = module),
        (error: unknown) => {
          request = undefined;
          throw error;
        },
      ));
    },
    get: () => loaded,
  };
}

const workflows = pageLoader(() => import("./workflows-page"));
const templates = pageLoader(() => import("./templates-page"));
export const loadWorkflowsPage = workflows.load;
export const loadTemplatesPage = templates.load;
export const getLoadedWorkflowsPage = () => workflows.get()?.WorkflowsPage;
export const getLoadedTemplatesPage = () => templates.get()?.TemplatesPage;
