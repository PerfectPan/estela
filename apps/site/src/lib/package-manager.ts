import { useEffect, useState } from "react";
import { isPackageManager, type PackageManager, PM_STORAGE_KEY } from "./pm-command.ts";

const listeners = new Set<(pm: PackageManager) => void>();

function readStoredPm(): PackageManager | undefined {
  try {
    const raw = sessionStorage.getItem(PM_STORAGE_KEY) ?? localStorage.getItem(PM_STORAGE_KEY);
    return isPackageManager(raw) ? raw : undefined;
  } catch {
    return undefined;
  }
}

function writeStoredPm(pm: PackageManager): void {
  try {
    sessionStorage.setItem(PM_STORAGE_KEY, pm);
    localStorage.setItem(PM_STORAGE_KEY, pm);
  } catch {
    // Private mode: keep selection in memory for this page.
  }
}

export function usePackageManager(): readonly [PackageManager, (next: PackageManager) => void] {
  const [pm, setPm] = useState<PackageManager>("npm");
  useEffect(() => {
    const saved = readStoredPm();
    if (saved) {
      setPm(saved);
    }
    const listener = (next: PackageManager) => setPm(next);
    listeners.add(listener);
    const onStorage = (e: StorageEvent) => {
      if (e.key === PM_STORAGE_KEY && isPackageManager(e.newValue)) {
        setPm(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const select = (next: PackageManager) => {
    writeStoredPm(next);
    for (const listener of listeners) {
      listener(next);
    }
  };
  return [pm, select] as const;
}
