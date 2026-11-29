import React from 'react';
import CodeBlock from '@theme/CodeBlock';
import { useRuntimeConfigValue } from '@site/src/utils/runtimeConfig';

/**
 * Install command block. Renders the default command passed as children, unless the
 * deployment sets a full replacement command in window.__RUNTIME_CONFIG__[envKey]
 * (static/config.js locally; generated from container env vars in Docker — see
 * docker/entrypoint.sh). Updates as soon as the runtime config arrives.
 *
 * Usage in MDX:
 *   <InstallCommand envKey="INSTALL_CMD_RPM_AGENT" language="bash">{`default command`}</InstallCommand>
 */
export default function InstallCommand({ envKey, language = 'bash', title, children }) {
  const override = useRuntimeConfigValue(envKey);

  return (
    <CodeBlock language={language} title={title}>
      {override || String(children).trim()}
    </CodeBlock>
  );
}
