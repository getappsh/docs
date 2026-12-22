---
title: Changelog
---

# Changelog

Release notes for GetApp Server, Agent, and Agent UI.

---

## v1.7

### Platform Version
- New Platform Version project type
- Link a platform version to a mandatory platform
- Platform-based, rule-driven offering
- Mandatory push for regular projects

### Server-to-Server Transfer
- Import, export, and snapshot between servers
- Automatic dependency handling
- Conflict strategies (oldest-wins, source-wins, target-wins, fail)
- Offline snapshots with get-in / get-out scripts

### Projects & Types
- Dynamic project types
- Associate a platform type with a device type
- Project display name separate from the project ID
- Fix platform releases: editable in the platform type, not the device type

### Actions & Deployment Orchestrator
- Delayed and scheduled action triggers
- New V2 Actions API
- Command action type
- Skip a task when its rule is not met
- Per-run parameters and task output
- Resume an install after reboot

### Rule Engine
- Rules based on installed version by project name

### Releases
- Install manifest validation
- Release wizard respects user permissions

### Security
- Signing status and retry per artifact
- Failed signature blocks the release
- SBOM report view and download

### Monitoring
- Live agent logs in the dashboard
- Halted download and install states
- Fix device status ordering and cancel/resume

### Agent UI
- New unified launcher as the default mode
- New Application page
- Left and right side information panels
- Server-driven UI configuration
- New profile panel
- Retry any failed action
- Fix component disappearing after uninstall
- Fix downloaded apps shown as installed

### Agent
- Custom data folder in the Windows installer
- Custom `.env` file path
- Fix pause and cancel during delivery preparation

### Dashboard
- "Install on platform" button in the platforms table
- Launcher widget and sticky-note titles
- Fix platform names shown as device types
- Fix "Online" count
- Store fixes
- Fix config map owner unable to delete a config map

---

## v1.6.5

### Delivery
- Ability to deliver releases from an end device to the CDN

### Maps
- Map type support

---

## v1.6.4

### Upload
- Fix hash and Cosign

---

## v1.6.3

### Agent 
- Abillity to change log level

### Agent UI
- Initiate Discovery from the Agent UI on refresh
- Redeliver from the Delivery Agent panel

### Security
- Cosign signing and SBOM support, with UI display
- Scheduled (cron) hash verification of files

### Dashboard
- Fix creating groups in the config map
- Fix selecting all versions compatible with a device type

---

## v1.6.2

### AppStore
- Agent UI for the AppStore
- Notification banners
- AppStore improvements

### Dashboard
- Orchestrator builder fix
- Device type entry improvements and latest version
- Fix duplicate release
- Configuration Catalog
- Improved new project form
- Monitor and clipboard widgets in the workspace
- Access the dashboard without the Keycloak UI
- Fix platform name
- Pagination fix for platforms, catalog, and users
- Dashboard search fix
- Platform sort and filter improvements

### Authentication
- User groups

### Agent
- Fix OpenSSL support

### Upload
- Fix S3 support

---

## v1.6

### Platform
- Platform status reporting
- Platform analytics
- Platform actions and event tracking

### Actions & Deployment Orchestrator
- Installation across devices on a platform
- Configuration Action
- Uninstall Action
- Verification Action
- Up/Down/Restart Action

### CDN
- Deliver release artifacts to the CDN from the edge, with a Load option
- New CRUD API on the server

### GetConfig
- Support upload a file as config
- Delivery to end device files by groups

### Agent UI
- New Agent UI

### Rule Engine
- Rules based on the installed version

### Dashboard
- Support for additional repositories
- Workspace support
- Dashboard permissions
- User-group assignment
- User and permission management via the UI

---

## v1.5

### Platform
- Combine devices into a platform with a unique ID and dashboard view
- Platform metadata generation
- Platform API routes added to GetAppService (Swagger)

### Groups
- Add platforms to groups
- Automatic group assignment by metadata
- Pending groups

### Types
- Pending types
- Multiple releases per type

### Actions & Deployment Orchestrator
- Ordered installation sequencing
- Rule-based decision engine
- Rollback support
- Installation verification
- Deployment actions via API
- Placeholders Support (Config, Device, Env, Release)

### Releases
- Release creation via a guided wizard
- Duplicate an existing release

### Dashboard
- Parallel multi-file uploads
- Attach existing files from OCI

### GetConfig
- Platform and device configuration via GetConfig

### Security
- Co-signing in the Proxy and CDN

---

## v1.4

### Agent UI
- Merge device stores into a single unified store on the platform

### Agent API
- Swagger wrapper covering multiple agent roles

### CDN
- Real-time delivery and retrieval of agent-to-server data over the CDN

### Monitoring
- Agent-to-CDN/Server log and metric monitoring Collector
- Reactive Mode

### Dashboard
- Global search across project versions

### GetConfig
- Configuration retrieval over SSE

---

## v1.2

### UI
- New AppStore-style UI (compatible with Agent V2)
- Launch applications directly from the UI
- Multi-device platform view
- Delivery UI supporting USB and IM delivery methods

### API & Agent
- New V2 Agent API (backward compatible)
- Swagger documentation available at `/api-docs/v2`
- Device metadata reporting: OS, battery level, and location
- Device enrollment via API and YAML

### CDN
- Agent-to-agent connectivity over the CDN
- Device data and releases delivered via the CDN
- Delivery and deployment actions executed over the CDN

### Security
- Cosign-based artifact signing
- Automatic SBOM report generation per artifact
- Mandatory push rule enforcement
- Rule support for disconnected environments

### Releases
- Release dependency management, via JSON or the UI
- Pending Versions manager
- Sequential pending-releases queue

### Rule Engine
- Policy-based device restrictions
- Automatic delivery rules
- Rules debugger with device-match visualization

### Monitoring
- Agent Watch: integrated Grafana, Splunk, and UI monitoring
- Email alerts on errors
- CLI supporting one-shot commands and an interactive shell

### Dashboard
- Archive projects and releases
- GitOps integration with auto-release on commit
- Artifact downloads from the dashboard
- Enable/disable push, with error visibility

### GetConfig
- Key-value configuration groups per device
- Config map creation
- Agent configuration via GetConfig
