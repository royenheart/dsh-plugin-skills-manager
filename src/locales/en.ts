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

  'compat.settings': 'deepseek-harness lacks the Web settings exposure patch (patches/0002); skill overrides cannot be saved.',
  'compat.source': 'deepseek-harness lacks the skill.list source patch (patches/0002); source filtering is disabled and all discovered skills are listed.',
  'compat.cwd': 'deepseek-harness lacks the skill.list cwd patch (patches/0002); workspace discovery is degraded: sessions under this workspace are tried, otherwise skills can only be added by name.',
  'compat.deny': 'deepseek-harness lacks the cross-layer deny patch (patches/0002); disabled skills may still be visible to the model.',
  'compat.workspace-entry': 'deepseek-harness lacks the workspace menu slot patch (patches/0001); the workspace entry is unavailable, use the session or global panel instead.',
}
