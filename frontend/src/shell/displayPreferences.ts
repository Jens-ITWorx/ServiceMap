import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/**
 * Motion and presentation are display preferences of this browser, not of
 * the workspace: they live in localStorage and never reach the API.
 * Motion defaults to off when the system asks for reduced motion.
 */
const MOTION_KEY = "servicemap.motion";
const PRESENTATION_KEY = "servicemap.presentation";

export type MotionMode = "system" | "on" | "off";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function readPreference(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or a full quota: the preference holds for this tab only.
  }
}

function readMotionMode(): MotionMode {
  const saved = readPreference(MOTION_KEY);
  if (saved === "1" || saved === "on") return "on";
  if (saved === "0" || saved === "off") return "off";
  return "system";
}

function subscribeToMotion(listener: () => void) {
  const query = window.matchMedia?.(REDUCED_MOTION);
  query?.addEventListener?.("change", listener);
  return () => query?.removeEventListener?.("change", listener);
}

const prefersReducedMotion = () => window.matchMedia?.(REDUCED_MOTION).matches ?? false;

export function useDisplayPreferences() {
  const [motionMode, setMotionMode] = useState(readMotionMode);
  const reduced = useSyncExternalStore(subscribeToMotion, prefersReducedMotion);
  const motion = motionMode === "system" ? !reduced : motionMode === "on";
  const [presentation, setPresentation] = useState(() => readPreference(PRESENTATION_KEY) === "1");
  useEffect(() => writePreference(MOTION_KEY, motionMode), [motionMode]);
  useEffect(() => writePreference(PRESENTATION_KEY, presentation ? "1" : "0"), [presentation]);
  const togglePresentation = useCallback(() => setPresentation((value) => !value), []);
  return { motion, motionMode, setMotionMode, presentation, togglePresentation };
}
