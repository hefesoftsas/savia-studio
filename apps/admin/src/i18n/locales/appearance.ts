import { registerRouteMessages } from "../route-messages";

export const appearanceMessagesByLocale = {
  en: {
    appearance: {
      title: "Appearance",
      show: "Show appearance",
      hide: "Hide appearance",
      palette: "Palette",
      paletteCurrent: "Current palette: %{name}",
      changePalette: "Change color palette: %{name}",
      choosePalette: "Choose a palette",
      paletteCurrentShort: "current: %{name}",
      lightMode: "Light mode",
      darkMode: "Dark mode",
      enableLightMode: "Enable light mode",
      enableDarkMode: "Enable dark mode",
      themeCurrentLight: "Current theme: light",
      themeCurrentDark: "Current theme: dark",
    },
  },
  es: {
    appearance: {
      title: "Apariencia",
      show: "Mostrar apariencia",
      hide: "Ocultar apariencia",
      palette: "Paleta",
      paletteCurrent: "Paleta actual: %{name}",
      changePalette: "Cambiar paleta de color: %{name}",
      choosePalette: "Elige una paleta",
      paletteCurrentShort: "actual: %{name}",
      lightMode: "Modo claro",
      darkMode: "Modo oscuro",
      enableLightMode: "Activar modo claro",
      enableDarkMode: "Activar modo oscuro",
      themeCurrentLight: "Tema actual: claro",
      themeCurrentDark: "Tema actual: oscuro",
    },
  },
  pt: {
    appearance: {
      title: "Aparência",
      show: "Mostrar aparência",
      hide: "Ocultar aparência",
      palette: "Paleta",
      paletteCurrent: "Paleta atual: %{name}",
      changePalette: "Alterar paleta de cores: %{name}",
      choosePalette: "Escolha uma paleta",
      paletteCurrentShort: "atual: %{name}",
      lightMode: "Modo claro",
      darkMode: "Modo escuro",
      enableLightMode: "Ativar modo claro",
      enableDarkMode: "Ativar modo escuro",
      themeCurrentLight: "Tema atual: claro",
      themeCurrentDark: "Tema atual: escuro",
    },
  },
} as const;

registerRouteMessages(appearanceMessagesByLocale);
