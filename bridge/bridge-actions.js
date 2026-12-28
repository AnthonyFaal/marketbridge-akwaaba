import { getActions } from '../site-actions.js';

// Public catalogue data only. This module is loaded by the supplier's origin-owned
// action bridge, so every execute() runs on the supplier site rather than the buyer.
const PUBLIC_READS = new Set(['get_inventory', 'get_supplier_terms']);
const PUBLIC_CALLERS = ['*'];

export function registerActions(registry) {
  for (const action of getActions()) {
    if (!PUBLIC_READS.has(action.name) || action.effect !== 'read') continue;
    registry.register({
      name: action.name,
      description: action.description,
      inputSchema: action.parameters,
      effect: 'read',
      availability: 'bridge',
      callerOrigins: PUBLIC_CALLERS,
      execute: action.execute
    });
  }
}
