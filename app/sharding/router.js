const CENTRAL_NODE_ID = 0;
const NS_NODE_ID = 1;
const OTHER_COMPANIES_NODE_ID = 2;

const companiesOnOtherNode = new Set([
  'NS Int',
  'Eurobahn',
  'Arriva',
  'VIAS',
  'NMBS',
  'Blauwnet',
  'R-net',
  'RRReis',
  'DB',
  'Eu Sleeper',
  'Breng',
  'EB',
  'Kelois',
]);

export function getHomeNodeId(company) {
  const name = typeof company === 'string' ? company.trim() : '';

  if (name === 'NS') return NS_NODE_ID;
  if (companiesOnOtherNode.has(name)) return OTHER_COMPANIES_NODE_ID;

  throw new Error(`No shard configured for company: ${company}`);
}

export function getWriteNodeIds(company) {
  return [CENTRAL_NODE_ID, getHomeNodeId(company)];
}

export function getReadNodeIds(company) {
  const homeNodeId = getHomeNodeId(company);

  return [homeNodeId, CENTRAL_NODE_ID];
}

export default [CENTRAL_NODE_ID, NS_NODE_ID, OTHER_COMPANIES_NODE_ID];