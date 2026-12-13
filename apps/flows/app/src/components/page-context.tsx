import { createContext, ReactNode, useContext, useState } from "react";

export type BreadcrumbItem = {
  label: string;
  to?: string;
};

type PageContextType = {
  // Breadcrumb state
  breadcrumbs: BreadcrumbItem[];
  setBreadcrumbs: (items: BreadcrumbItem[]) => void;

  // Add future page-level state here
  // pageTitle?: string;
  // setPageTitle?: (title: string) => void;
  // etc.
};

const PageContext = createContext<PageContextType>({
  breadcrumbs: [],
  setBreadcrumbs: () => {},
});

// Pages that publish a breadcrumb should not rerender when the header reads it.
const BreadcrumbsSetterContext = createContext<
  PageContextType["setBreadcrumbs"]
>(() => {});

export function PageProvider({ children }: { children: ReactNode }) {
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);

  // Create value object with all page context
  const pageContext = {
    // Breadcrumb state
    breadcrumbs,
    setBreadcrumbs,

    // Future page-level state would be added here
  };

  return (
    <BreadcrumbsSetterContext.Provider value={setBreadcrumbs}>
      <PageContext.Provider value={pageContext}>
        {children}
      </PageContext.Provider>
    </BreadcrumbsSetterContext.Provider>
  );
}

// Specialized hooks for specific page features
export function useBreadcrumbs() {
  const { breadcrumbs, setBreadcrumbs } = useContext(PageContext);
  return { breadcrumbs, setBreadcrumbs };
}

export function useBreadcrumbsSetter() {
  return useContext(BreadcrumbsSetterContext);
}
