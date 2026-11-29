window.__RUNTIME_CONFIG__ = {
  DASHBOARD_URL: "${DASHBOARD_URL}",
  SERVER_API_URL: "${SERVER_API_URL}",
  // Full install commands shown on Getting Started. Empty = the page's default command.
  INSTALL_CMD_RPM_AGENT: "${INSTALL_CMD_RPM_AGENT}",
  INSTALL_CMD_RPM_UI: "${INSTALL_CMD_RPM_UI}",
  INSTALL_CMD_MSI_AGENT: "${INSTALL_CMD_MSI_AGENT}"
};
// Tell already-mounted components (src/utils/runtimeConfig.js) the config is here.
window.dispatchEvent(new Event('runtime-config-loaded'));
