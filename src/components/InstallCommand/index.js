import React from 'react';
import CodeBlock from '@theme/CodeBlock';
import { useRuntimeConfigValue } from '@site/src/utils/runtimeConfig';

/** Placeholder in the default command, replaced with this deployment's server URL. */
const SERVER_URL_TOKEN = '{SERVER_API_URL}';
/** Shown until the runtime config arrives (SSR, first paint) or when it has no server URL. */
const SERVER_URL_FALLBACK = 'https://<your-getapp-server>';

/**
 * Install command block. Renders the default command passed as children, with
 * {SERVER_API_URL} replaced by window.__RUNTIME_CONFIG__.SERVER_API_URL, so each deployment
 * shows its own server. A deployment can also replace the whole command by setting
 * window.__RUNTIME_CONFIG__[envKey]. Both come from static/config.js locally and from
 * container env vars in Docker (see docker/entrypoint.sh), and update as soon as the runtime
 * config arrives.
 *
 * Usage in MDX:
 *   <InstallCommand envKey="INSTALL_CMD_RPM_AGENT" language="bash">{`sudo env GETAPP_BASE_URL={SERVER_API_URL} ...`}</InstallCommand>
 */
export default function InstallCommand({ envKey, language = 'bash', title, children }) {
  const override = useRuntimeConfigValue(envKey);
  const serverUrl = useRuntimeConfigValue('SERVER_API_URL').replace(/\/+$/, '');

  const command =
    override ||
    String(children).trim().split(SERVER_URL_TOKEN).join(serverUrl || SERVER_URL_FALLBACK);

  return (
    <CodeBlock language={language} title={title}>
      {command}
    </CodeBlock>
  );
}
