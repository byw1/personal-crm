/**
 * Where the user's Claude can reach this CRM from: any device (connected
 * through claude.ai), this computer or the home network only (Claude Desktop
 * or Claude Code), or nowhere yet.
 */
export type ClaudeReach = 'anywhere' | 'computer' | null;
