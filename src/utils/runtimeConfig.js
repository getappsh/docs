import { useEffect, useSyncExternalStore } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';

/**
 * Runtime config (window.__RUNTIME_CONFIG__) as a reactive store.
 *
 * The values come from /config.js: static/config.js locally, generated from container env
 * vars in Docker (see docker/entrypoint.sh). It is loaded by a blocking <script> in <head>
 * (docusaurus.config.js `headTags`), but components must not assume it already ran when they
 * mount: the request can be slow, fail, or be served stale. So instead of reading the global
 * once, components subscribe here and re-render whenever the config shows up.
 *
 * config.js announces itself by dispatching RUNTIME_CONFIG_EVENT. If the config is still
 * missing once the app mounts, the hook re-requests config.js (cache-busted) once.
 */
export const RUNTIME_CONFIG_EVENT = 'runtime-config-loaded';

const EMPTY = Object.freeze({});
const LOADING = Object.freeze({ status: 'loading', config: EMPTY });
const ERROR = Object.freeze({ status: 'error', config: EMPTY });

let snapshot = LOADING;
let failed = false;
let requested = false;

function getSnapshot() {
  const config = window.__RUNTIME_CONFIG__;
  if (config && typeof config === 'object') {
    if (snapshot.config !== config) snapshot = { status: 'ready', config };
  } else if (failed) {
    snapshot = ERROR;
  }
  return snapshot;
}

function getServerSnapshot() {
  return LOADING;
}

function subscribe(onChange) {
  window.addEventListener(RUNTIME_CONFIG_EVENT, onChange);
  return () => window.removeEventListener(RUNTIME_CONFIG_EVENT, onChange);
}

function notify() {
  window.dispatchEvent(new Event(RUNTIME_CONFIG_EVENT));
}

function requestConfig(src) {
  if (requested || window.__RUNTIME_CONFIG__) return;
  requested = true;
  const script = document.createElement('script');
  script.src = `${src}${src.includes('?') ? '&' : '?'}t=${Date.now()}`;
  script.async = true;
  script.onload = () => {
    if (!window.__RUNTIME_CONFIG__) failed = true;
    notify();
  };
  script.onerror = () => {
    failed = true;
    notify();
  };
  document.head.appendChild(script);
}

/**
 * Returns `{ status, config }`. `status` is 'loading' until config.js has run (always
 * 'loading' during SSR and the hydration render), then 'ready', or 'error' if it could not
 * be loaded. `config` is the config object (empty while loading or on error).
 */
export function useRuntimeConfig() {
  const src = useBaseUrl('/config.js');
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    // Pick up a config that loaded between render and effect, or fetch it if still missing.
    if (window.__RUNTIME_CONFIG__) notify();
    else requestConfig(src);
  }, [src]);

  return state;
}

/** Single value from the runtime config, trimmed; '' when unset or not loaded yet. */
export function useRuntimeConfigValue(key) {
  const { config } = useRuntimeConfig();
  const value = config[key];
  return typeof value === 'string' ? value.trim() : '';
}
