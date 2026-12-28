import { registerActions } from './bridge-actions.js';

// Small implementation of the Open Agentic Web action-bridge wire protocol
// (nsdeploy-actions-v1). It deliberately accepts read actions only and keeps all
// execution on this supplier's origin.
const PROTOCOL = 'nsdeploy-actions-v1';
const MAX_RESULT_BYTES = 64 * 1024;

function clone(value) {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value));
}

function validateSchema(schema, value) {
  if (!schema || schema.type !== 'object' || !value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Action arguments must be an object.');
  }
  for (const key of schema.required || []) {
    if (!Object.hasOwn(value, key)) throw new Error(`Missing required argument: ${key}`);
  }
  for (const [key, item] of Object.entries(value)) {
    const rule = schema.properties?.[key];
    if (!rule) throw new Error(`Unexpected argument: ${key}`);
    if (rule.type === 'string' && (typeof item !== 'string' || item.length < (rule.minLength ?? 0) || item.length > (rule.maxLength ?? Infinity))) {
      throw new Error(`Invalid string argument: ${key}`);
    }
    if (rule.type === 'integer' && (!Number.isInteger(item) || item < (rule.minimum ?? -Infinity) || item > (rule.maximum ?? Infinity))) {
      throw new Error(`Invalid integer argument: ${key}`);
    }
    if (rule.type === 'number' && (typeof item !== 'number' || !Number.isFinite(item) || item < (rule.minimum ?? -Infinity) || item > (rule.maximum ?? Infinity))) {
      throw new Error(`Invalid numeric argument: ${key}`);
    }
    if (rule.enum && !rule.enum.includes(item)) throw new Error(`Invalid choice for ${key}`);
  }
}

async function start() {
  const response = await fetch('./agent-manifest.json', { credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error(`Bridge manifest unavailable (${response.status}).`);
  const manifest = await response.json();
  const network = manifest.networks?.[0]?.name;
  if (!network || manifest.actions?.version !== 1) throw new Error('Bridge manifest is invalid.');

  const actions = new Map();
  await registerActions({
    register(definition) {
      if (!definition || typeof definition.name !== 'string' || typeof definition.execute !== 'function') {
        throw new Error('A bridge action needs a name and executor.');
      }
      if (definition.effect !== 'read' || definition.availability !== 'bridge') {
        throw new Error('This public supplier bridge accepts read-only bridge actions only.');
      }
      if (!Array.isArray(definition.callerOrigins) || !definition.callerOrigins.length) {
        throw new Error(`Action ${definition.name} must declare its caller origins.`);
      }
      if (actions.has(definition.name)) throw new Error(`Duplicate bridge action: ${definition.name}`);
      actions.set(definition.name, definition);
    }
  });

  const peer = window.opener || (window.parent !== window ? window.parent : null);
  if (!peer) {
    document.body.textContent = 'Open this page through an agentic website action.';
    return;
  }

  let connected = false;
  const ready = () => {
    if (!connected) peer.postMessage({ protocol: PROTOCOL, type: 'ready' }, '*');
  };
  const interval = setInterval(ready, 250);
  ready();
  window.addEventListener('pagehide', () => clearInterval(interval), { once: true });

  window.addEventListener('message', event => {
    if (connected || event.source !== peer || event.origin === 'null' || event.data?.protocol !== PROTOCOL || event.data?.type !== 'connect' || event.ports.length !== 1) return;
    connected = true;
    clearInterval(interval);
    const callerOrigin = event.origin;
    const allowed = [...actions.values()].filter(action => action.callerOrigins.includes('*') || action.callerOrigins.includes(callerOrigin));
    const port = event.ports[0];
    const seen = new Set();
    let busy = false;

    port.onmessage = async ({ data }) => {
      const id = data?.id;
      if (!Number.isSafeInteger(id)) return;
      try {
        const request = clone(data);
        if (request.type === 'catalog') {
          const value = allowed.map(({ name, description, inputSchema, outputSchema, effect, availability, slyData }) => ({ name, description, inputSchema, outputSchema, effect, availability, slyData }));
          port.postMessage({ id, ok: true, value });
          return;
        }
        if (request.type !== 'execute' || busy) throw new Error('Invalid or concurrent action request.');
        const action = allowed.find(item => item.name === request.name);
        if (!action || action.effect !== 'read' || action.availability !== 'bridge') throw new Error('Action is not exposed as a public read to this caller.');
        if (typeof request.requestId !== 'string' || !request.requestId || request.requestId.length > 200 || seen.has(request.requestId)) throw new Error('Invalid or repeated request ID.');
        validateSchema(action.inputSchema, request.args);
        busy = true;
        try {
          seen.add(request.requestId);
          const value = clone(await action.execute(request.args, { requestId: request.requestId, callerOrigin }));
          const encoded = JSON.stringify(value);
          if (encoded.length > MAX_RESULT_BYTES) throw new Error('Supplier result exceeds the public bridge response limit.');
          port.postMessage({ id, ok: true, value });
        } finally {
          busy = false;
        }
      } catch (error) {
        port.postMessage({ id, ok: false, error: String(error?.message || 'Supplier read failed.') });
      }
    };
    port.start();
  });
}

start().catch(error => {
  document.body.textContent = `Supplier action bridge unavailable: ${error.message}`;
  console.error(error);
});
