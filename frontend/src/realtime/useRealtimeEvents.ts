import { useEffect, useRef, useState } from "react";

import { subscribeToEvents } from "../api";
import { reconnectDelay, type RealtimeEvent } from "./refreshPlan";

type Options = {
  /** A server event arrived; the payload says what changed. */
  onEvent: (event: RealtimeEvent) => void;
  /** The stream (re)opened after a gap; anything may have been missed. */
  onResync: () => void;
  /** Periodic recovery while the stream is unavailable. */
  onFallback: () => void;
  fallbackIntervalMs?: number;
  /** A connection must stay up this long before backoff resets. */
  stableAfterMs?: number;
  /** A hidden tab keeps its stream this long before disconnecting. */
  hiddenGraceMs?: number;
};

export type RealtimeStatus = "connecting" | "live" | "offline";

/**
 * Event-driven refresh with bounded recovery when SSE is unavailable.
 *
 * - The fallback poll runs only while disconnected and the tab is visible.
 * - Reconnects use exponential backoff with jitter; the backoff resets only
 *   after a connection has been stable, so a proxy that accepts and then
 *   immediately drops the stream cannot cause a reconnect storm.
 * - After any gap (reconnect, or a tab that was hidden long enough to
 *   disconnect) one resync refresh recovers missed events.
 * - Briefly switching tabs keeps the stream: it closes only after
 *   ``hiddenGraceMs`` hidden, which avoids a reconnect plus a full refresh
 *   on every tab switch.
 */
export function useRealtimeEvents({
  onEvent,
  onResync,
  onFallback,
  fallbackIntervalMs = 60_000,
  stableAfterMs = 30_000,
  hiddenGraceMs = 60_000,
}: Options): RealtimeStatus {
  const eventRef = useRef(onEvent);
  const resyncRef = useRef(onResync);
  const fallbackRef = useRef(onFallback);
  const [status, setStatus] = useState<RealtimeStatus>("connecting");

  useEffect(() => {
    eventRef.current = onEvent;
    resyncRef.current = onResync;
    fallbackRef.current = onFallback;
  }, [onEvent, onResync, onFallback]);

  useEffect(() => {
    let disposed = false;
    let connected = false;
    let everOpened = false;
    let attempt = 0;
    let close: (() => void) | null = null;
    let reconnectTimer: number | undefined;
    let fallbackTimer: number | undefined;
    let stableTimer: number | undefined;
    let hiddenTimer: number | undefined;

    const clear = (handle: number | undefined, interval = false) => {
      if (handle === undefined) return;
      if (interval) window.clearInterval(handle);
      else window.clearTimeout(handle);
    };
    const disableFallback = () => {
      clear(fallbackTimer, true);
      fallbackTimer = undefined;
    };
    const enableFallback = () => {
      if (fallbackTimer !== undefined) return;
      fallbackTimer = window.setInterval(() => {
        if (!connected && !document.hidden) fallbackRef.current();
      }, fallbackIntervalMs);
    };
    const disconnect = () => {
      close?.();
      close = null;
      connected = false;
      clear(stableTimer);
      stableTimer = undefined;
    };
    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== undefined) return;
      const delay = reconnectDelay(attempt);
      attempt += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined;
        connect();
      }, delay);
    };
    const opened = () => {
      if (disposed || connected) return;
      connected = true;
      setStatus("live");
      disableFallback();
      clear(stableTimer);
      stableTimer = window.setTimeout(() => {
        attempt = 0;
      }, stableAfterMs);
      // The initial page load already fetched everything; any later open
      // follows a gap in which events may have been missed.
      if (everOpened) resyncRef.current();
      everOpened = true;
    };
    const connect = () => {
      if (disposed || document.hidden) return;
      disconnect();
      if (typeof EventSource === "undefined") {
        setStatus("offline");
        enableFallback();
        return;
      }
      close = subscribeToEvents(
        (event) => {
          opened();
          eventRef.current(event as RealtimeEvent);
        },
        () => {
          if (disposed) return;
          disconnect();
          setStatus("offline");
          enableFallback();
          scheduleReconnect();
        },
        opened,
      );
    };
    const onVisibility = () => {
      if (document.hidden) {
        clear(hiddenTimer);
        hiddenTimer = window.setTimeout(() => {
          hiddenTimer = undefined;
          clear(reconnectTimer);
          reconnectTimer = undefined;
          disconnect();
          setStatus("offline");
        }, hiddenGraceMs);
        return;
      }
      clear(hiddenTimer);
      hiddenTimer = undefined;
      if (!connected && reconnectTimer === undefined) {
        attempt = 0;
        connect();
      }
    };

    connect();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      disconnect();
      disableFallback();
      clear(reconnectTimer);
      clear(hiddenTimer);
    };
  }, [fallbackIntervalMs, stableAfterMs, hiddenGraceMs]);

  return status;
}
