import { useEffect, type PropsWithChildren } from "react";
import type { ColorTheme } from "@/color-theme";
import { useTenantBranding } from "@/features/tenant-branding/tenant-branding-provider";

import type { Theme } from "./theme-context";
import { ThemeProviderContext } from "./theme-context";
import { useAppearancePreferences } from "./appearance-preferences-sync";

/** Applies the tenant appearance and the user's saved override to the admin. */
export function ThemeProvider({ children }: PropsWithChildren) {
  const { branding } = useTenantBranding();
  const {
    appearance: { theme, colorTheme },
    changeAppearance,
  } = useAppearancePreferences({
    theme: branding?.defaultThemeMode ?? "light",
    colorTheme: branding?.defaultColorTheme ?? "emerald",
  });

  useEffect(() => {
    const root = document.documentElement;
    const mode =
      theme === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : theme;

    root.classList.remove("light", "dark");
    root.classList.add(mode);
    return () => root.classList.remove(mode);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.colorTheme = colorTheme;
    return () => {
      delete root.dataset.colorTheme;
    };
  }, [colorTheme]);

  const value = {
    theme,
    setTheme: (theme: Theme) => changeAppearance({ theme }),
    colorTheme,
    setColorTheme: (colorTheme: ColorTheme) => changeAppearance({ colorTheme }),
  };

  return (
    <ThemeProviderContext.Provider value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}
