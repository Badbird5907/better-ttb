import { DEMO_MODE, workspaceStorage } from "./demo/mode";
import * as React from "react";

import {
  THEME_STORAGE_KEY,
  applyTheme,
  isTheme,
  readStoredTheme,
  type Theme,
} from "@/lib/theme";

/**
 * Reads and persists the workspace theme, applies the html class, and
 * keeps the resolved theme in sync when following the system preference.
 */
export function useTheme(): {
  theme: Theme;
  setTheme: (theme: Theme) => void;
} {
  const [theme, setThemeState] = React.useState<Theme>("system");

  React.useEffect(() => {
    setThemeState(readStoredTheme());
  }, []);

  // Follow theme changes made in other tabs; the storage event only fires in
  // tabs that did not perform the write.
  React.useEffect(() => {
    if (DEMO_MODE) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) {
        return;
      }

      setThemeState(isTheme(event.newValue) ? event.newValue : "system");
    };

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  React.useEffect(() => {
    applyTheme(theme);

    if (theme !== "system" || typeof window === "undefined") {
      return;
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");

    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);

  const setTheme = React.useCallback((next: Theme) => {
    setThemeState(next);

    try {
      workspaceStorage().setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage failures (private mode, etc.)
    }
  }, []);

  return { theme, setTheme };
}

/**
 * Tracks the resolved (light | dark) theme by observing the html `dark` class,
 * so consumers react to both explicit toggles and system-preference changes.
 */
export function useResolvedTheme(): "light" | "dark" {
  const [resolved, setResolved] = React.useState<"light" | "dark">("light");

  React.useEffect(() => {
    const root = document.documentElement;
    const update = () =>
      setResolved(root.classList.contains("dark") ? "dark" : "light");

    update();

    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });

    return () => observer.disconnect();
  }, []);

  return resolved;
}
