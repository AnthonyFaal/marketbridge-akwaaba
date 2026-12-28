const CATALOG_URL = new URL('./catalog.json', import.meta.url);
let catalogPromise;
async function getCatalog() {
  if (!catalogPromise) {
    catalogPromise = fetch(CATALOG_URL, { credentials: 'omit', cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error(`Catalogue unavailable (${response.status}).`);
      return response.json();
    });
  }
  return catalogPromise;
}
function matchQuery(products, query) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return products;
  const terms = q.split(/\s+/).filter(Boolean);
  return products.filter(product => {
    const haystack = `${product.name} ${product.category} ${product.unit} ${product.notes}`.toLowerCase();
    return terms.some(term => haystack.includes(term)) || (q.includes('rice') && product.category.toLowerCase().includes('grains')) || (q.includes('egg') && product.name.toLowerCase().includes('egg'));
  });
}

export function getActions() {
  return [
    {
      name: 'get_inventory',
      description: 'Read this supplier’s published product catalogue. Returns matching product names, units, listed unit prices in GHS and a stock snapshot. The result identifies whether the catalogue is synthetic demo data or supplier-published data. It does not reserve or update inventory.',
      effect: 'read',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', maxLength: 120, description: 'Product description or category to search.' },
          quantity: { type: 'integer', minimum: 1, maximum: 10000, description: 'Quantity to include for context; this does not reserve units.' }
        },
        required: ['query','quantity'], additionalProperties: false
      },
      execute: async ({ query = '', quantity = 1 }) => {
        const catalog = await getCatalog();
        const found = matchQuery(catalog.products, query).map(product => ({
          id: product.id, name: product.name, category: product.category, unit: product.unit,
          unitPriceGHS: product.unitPrice, requestedQuantity: quantity,
          indicativeSubtotalGHS: product.unitPrice * quantity,
          stockSnapshotUnits: product.stockUnits, minimumOrder: product.minimumOrder, notes: product.notes
        }));
        return { supplierId: catalog.supplierId, supplierName: catalog.supplierName, demoData: catalog.demoData === true, currency: catalog.currency || 'GHS', catalogueUpdatedAt: catalog.updatedAt, query, results: found, stockDisclaimer: catalog.demoData === true ? 'Synthetic demonstration snapshot only. No stock is reserved; confirm current availability directly.' : 'Supplier-published snapshot only. No stock is reserved; confirm current availability directly.' };
      }
    },
    {
      name: 'get_supplier_terms',
      description: 'Read the supplier-published delivery and payment terms. The result identifies whether the catalogue is synthetic demo data or supplier-published data.',
      effect: 'read',
      parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
      execute: async () => {
        const catalog = await getCatalog();
        return { supplierId: catalog.supplierId, supplierName: catalog.supplierName, demoData: catalog.demoData === true, currency: catalog.currency || 'GHS', terms: catalog.terms, disclaimer: catalog.demoData === true ? 'These are demonstration terms. Confirm all terms directly with the supplier before buying.' : 'These are supplier-published terms, not a guaranteed offer. Confirm all terms directly with the supplier before buying.' };
      }
    }
  ];
}


// Standard site-action registration used by the Open Agentic Web runtime.
// The supplier page keeps these local to its own origin; the bridge module below
// registers only the separately approved public read subset for remote callers.
export function registerActions(registry) {
  for (const action of getActions()) {
    registry.register({
      name: action.name,
      description: action.description,
      inputSchema: action.parameters,
      effect: action.effect,
      availability: 'local-only',
      callerOrigins: [],
      execute: action.execute
    });
  }
}
