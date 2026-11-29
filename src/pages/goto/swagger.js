import React, { useEffect } from 'react';
import Layout from '@theme/Layout';
import { useRuntimeConfig } from '@site/src/utils/runtimeConfig';

export default function GotoSwagger() {
  const { status, config } = useRuntimeConfig();
  const value = typeof config.SERVER_API_URL === 'string' ? config.SERVER_API_URL.trim() : '';
  const missing = (status === 'ready' && !value) || status === 'error';

  useEffect(() => {
    if (value) {
      window.location.replace(value.replace(/\/$/, '') + '/docs');
    }
  }, [value]);

  return (
    <Layout title="Swagger">
      <main style={{ padding: '4rem 2rem', textAlign: 'center' }}>
        <p>{missing ? 'Server API URL is not configured for this deployment.' : 'Redirecting to the Server Swagger UI…'}</p>
      </main>
    </Layout>
  );
}
