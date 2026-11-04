// app-server overrides for the two evaluated approaches. Neither touches the chat brain's process.
const { CODEX_CONFIG, userMcpOff, readUserConfig } = require('../../src/codex');

// Probe A: Codex's built-in Windows computer use (the computer-use plugin driving the node_repl MCP server and
// the desktop app's helper). Everything else in the user's ~/.codex/config.toml is switched off: every other
// MCP server and plugin, shell, patching, hooks, notify. Only electron.exe (the scratch target) is allowed.
function builtinConfig() {
  const user = readUserConfig();
  const cfg = {
    forced_login_method: 'chatgpt', model_provider: 'openai',
    approval_policy: 'on-request', sandbox_mode: 'read-only', web_search: 'disabled',
    'features.shell_tool': false, 'features.unified_exec': false, 'features.apply_patch_freeform': false,
    'features.multi_agent': false, 'features.multi_agent_v2': false, 'features.hooks': false, 'features.memory_tool': false,
    'features.computer_use': true, 'features.apps': false, 'apps._default.enabled': false, 'features.plugins': true,
    'agents.enabled': false, notify: [], 'history.persistence': 'none', 'analytics.enabled': false,
    'computer_use.default_app_access': 'deny',
    'computer_use.windows.exes': [{ product_name: 'Electron', publisher_name: 'GitHub, Inc.', binary_name: 'electron.exe', access: 'allow' }],
  };
  // A whole-table override (measured: a dotted `-c plugins."a@b".enabled=false` is not applied). MCP servers are
  // switched off per thread instead (builtinThreadConfig).
  cfg.plugins = {};
  for (const [, name] of user.matchAll(/^\[plugins\."([^"]+)"\]/gm)) cfg.plugins[name] = { enabled: name === 'computer-use@openai-bundled' };
  return cfg;
}

// MCP servers only switch off in the thread/start config: every user server but node_repl.
const builtinThreadConfig = () => { const off = userMcpOff(readUserConfig()); delete off.node_repl; return { mcp_servers: off }; };

// Probe B: the chat brain's tool-free thread config; the only tools are the dynamic ones passed to thread/start.
// Measured: with code_mode_host off (as in the brain) the model never sees the dynamic tools ("desktop control is
// unavailable", 5/5 turns); codex 0.166 routes them through code mode, so B turns it back on. CU_EVAL_NO_CODE_MODE=1
// reproduces the failure.
const dynamicConfig = () => ({ ...CODEX_CONFIG, mcp_servers: userMcpOff(readUserConfig()), 'features.code_mode_host': !process.env.CU_EVAL_NO_CODE_MODE });

module.exports = { builtinConfig, builtinThreadConfig, dynamicConfig };
