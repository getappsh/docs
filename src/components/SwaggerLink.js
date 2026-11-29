import React from 'react';
import { useRuntimeConfigValue } from '@site/src/utils/runtimeConfig';

/**
 * "Open in Swagger" button. Reads the base URL from window.__RUNTIME_CONFIG__.SERVER_API_URL
 * (see docker/entrypoint.sh) rather than a build-time value, so the same built image can point
 * at a different server per deployment. Renders nothing until the runtime config is available
 * client-side (it is never there during SSR), then appears without a reload.
 */
export default function SwaggerLink({ path, label = 'Open in Swagger ↗' }) {
  const base = useRuntimeConfigValue('SERVER_API_URL');

  if (!base) {
    return null;
  }

  return (
    <a
      href={base.replace(/\/$/, '') + path}
      target="_blank"
      rel="noopener noreferrer"
      className="button button--outline button--primary"
      style={{ marginBottom: '1rem' }}
    >
      {label}
    </a>
  );
}
