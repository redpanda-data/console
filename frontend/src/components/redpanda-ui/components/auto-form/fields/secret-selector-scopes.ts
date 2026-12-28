type Scope = number;

const SCOPE_MAP: Record<string, Scope> = {
  REDPANDA_CONNECT: 1,
  REDPANDA_CLUSTER: 2,
  MCP_SERVER: 3,
  AI_AGENT: 4,
  AI_GATEWAY: 5,
};

export function resolveSecretScopes(scopeString: string | undefined) {
  if (!(scopeString !== undefined && scopeString !== '')) {
    return [] satisfies readonly unknown[];
  }
  const scope = SCOPE_MAP[scopeString];
  return (scope === undefined ? [] : [scope]) satisfies readonly unknown[];
}
