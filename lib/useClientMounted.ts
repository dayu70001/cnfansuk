"use client";

import { useSyncExternalStore } from "react";

const subscribeToMount = () => () => undefined;
const getClientMountedSnapshot = () => true;
const getServerMountedSnapshot = () => false;

/** Hydration-safe client-only mount signal for portals that must not render into the server tree. */
export function useClientMounted(): boolean {
  return useSyncExternalStore(subscribeToMount, getClientMountedSnapshot, getServerMountedSnapshot);
}
