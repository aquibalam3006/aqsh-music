"use client";

import { useEffect, useSyncExternalStore } from "react";

/*
 * Installing the site as an app. Chrome, Edge and Android browsers offer it through an event that
 * may come long before the Download page is open, so it's kept here from the first page on.
 * iPhone and iPad have no such event: the Download page explains the steps instead.
 */

type InstallPrompt = Event & { prompt: () => Promise<{ outcome: "accepted" | "dismissed" }> };

let waiting: InstallPrompt | null = null;
let installed = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export function PwaSetup() {
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      waiting = e as InstallPrompt;
      changed();
    };
    const onInstalled = () => {
      waiting = null;
      installed = true;
      changed();
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    // Not during development: its files keep their names when they change.
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  return null;
}

type State = "unknown" | "ready" | "installed" | "ios" | "manual";
function read(): State {
  if (installed || window.matchMedia("(display-mode: standalone)").matches) return "installed";
  if (waiting) return "ready";
  // iPads say they are Macs, but only they have a touch screen.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  return "manual";
}

export function InstallCard() {
  const state = useSyncExternalStore<State>(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => "unknown",
  );
  return (
    <div className="install-card" data-install={state}>
      {state === "installed" && <p>AQSH is installed on this device. Open it from your home screen or apps list.</p>}
      {state === "ready" && (
        <>
          <p>One press, no app store. It opens in its own window, like any other app.</p>
          <button
            type="button"
            className="install-button"
            onClick={async () => {
              const event = waiting;
              if (!event) return;
              // Each offer can be used once; the browser sends another if it was turned down.
              waiting = null;
              const { outcome } = await event.prompt();
              if (outcome === "accepted") installed = true;
              changed();
            }}
          >
            Install AQSH
          </button>
        </>
      )}
      {state === "ios" && (
        <ol>
          <li>Open this page in Safari and tap the Share button.</li>
          <li>Choose “Add to Home Screen”.</li>
          <li>Tap “Add”. AQSH is now on your home screen.</li>
        </ol>
      )}
      {(state === "manual" || state === "unknown") && (
        <ol>
          <li>Open this site in Chrome or Edge.</li>
          <li>On a computer: press the install icon at the end of the address bar. On Android: open the ⋮ menu and choose “Install app” or “Add to Home screen”.</li>
          <li>Confirm. AQSH then opens from your apps like any other.</li>
        </ol>
      )}
    </div>
  );
}
