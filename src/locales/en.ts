import type { SkillManagerKey } from './keys.ts'

/** English dictionary for the skills-manager namespace. */
export const en: Record<SkillManagerKey, string> = {
  'nav.workspace-entry': 'Manage skills',
  'nav.session-tab': 'Skills',
  'nav.new-session': 'Manage skills',
  'nav.settings-section': 'Skills',

  'page.title': 'Skill Management',
  'page.description': 'Enable or disable skills. Scope precedence: session > workspace > global. Shift-select a range or Ctrl-select individual skills to batch enable/disable.',
  'page.global-title': 'Global Skill Settings',
  'page.workspace-title': 'Workspace Skill Settings',
  'page.session-title': 'Session Skill Settings',

  'scope.global': 'Global',
  'scope.workspace': 'Workspace',
  'scope.session': 'Session',
  'workspace.placeholder': 'Select a workspace…',
  'workspace.empty': 'No workspaces yet. Add one from the sidebar first.',
  'scope.inherit': 'Inherit',

  'action.enable': 'Enable',
  'action.disable': 'Disable',
  'action.enable-selected': 'Enable ({count})',
  'action.disable-selected': 'Disable ({count})',
  'action.enable-all': 'Enable all',
  'action.disable-all': 'Disable all',
  'action.reset': 'Reset',
  'action.save': 'Save',
  'action.cancel': 'Cancel',
  'action.close': 'Close',
  'action.clear-selection': 'Clear selection',
  'action.add-skill': 'Add skill',
  'action.clear-search': 'Clear search',

  'status.enabled': 'Enabled',
  'status.disabled': 'Disabled',
  'status.enabled-inherited': 'Enabled (inherited)',
  'status.disabled-inherited': 'Disabled (inherited)',
  'status.no-skills': 'No skills found',
  'status.loading': 'Loading…',

  'search.placeholder': 'Search skills…',

  'source.project-dsh': 'Project .dsh',
  'source.project-agents': '.agents',
  'source.user-dsh': 'User .dsh',
  'source.user-agents': 'User .agents',

  'hint.inherited-from': 'Inherited from {scope}',
  'hint.overrides': 'Overrides {scope}',
  'hint.default-enabled': 'Enabled by default',

  'compat.settings': 'Skill overrides cannot be saved right now: the skills-manager settings namespace is unavailable and the remote write channel is not ready. Confirm the skills-manager host plugin is installed; when accessing through a non-localhost proxy, confirm the proxy forwards dsh web session authentication.',
  'compat.source': 'This listing has no source labels, so global and workspace skills cannot be distinguished; all discovered skills are listed. Confirm the skills-manager host plugin is installed (the panel list uses its HTTP route) and reload.',
  'compat.cwd': 'Skills cannot be listed by workspace directory, so workspace discovery is degraded. Confirm the skills-manager host plugin is installed, or that a session already exists under this workspace.',
  'compat.deny': 'The host skill catalog still exposes a disabled skill to the model or to user invocation. Restart dsh so skills-manager can attach enforcement on each preset standing layer; if this persists, check the host log for standing-bind failures.',
}
