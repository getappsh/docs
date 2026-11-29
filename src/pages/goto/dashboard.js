import React, { useEffect } from 'react';
import Layout from '@theme/Layout';
import { useRuntimeConfig } from '@site/src/utils/runtimeConfig';

export default function GotoDashboard() {
  const { status, config } = useRuntimeConfig();
  const value = typeof config.DASHBOARD_URL === 'string' ? config.DASHBOARD_URL.trim() : '';
  const missing = (status === 'ready' && !value) || status === 'error';

  useEffect(() => {
    if (value) {
      window.location.replace(value);
    }
  }, [value]);

  return (
    <Layout title="Dashboard">
      <main style={{ padding: '4rem 2rem', textAlign: 'center' }}>
        <p>{missing ? 'Dashboard URL is not configured for this deployment.' : 'Redirecting to the GetApp Dashboard…'}</p>
      </main>
    </Layout>
  );
}
