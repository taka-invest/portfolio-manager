'use strict';
// Synthetic /api/financials?view=valuation response: revenue grows 50% a year, 100M diluted shares.
module.exports = ({ margin = 0.3, keep = 11, annual = null, ...rest } = {}) => {
  const ends = [];
  for (let y = 2024; y <= 2026; y++) for (const md of ['03-31', '06-30', '09-30', '12-31']) ends.push(`${y}-${md}`);
  const all = ends.slice(0, 11).map((end, i) => {
    const revenue = 2e8 * 1.5 ** (i / 4);
    return { start: end.slice(0, 8) + '01', end, filed: '2026-11-01', revenue, operatingIncome: revenue * 0.4, netIncome: revenue * margin,
      netIncomeContinuing: null, dilutedShares: 1e8, epsDilutedTtm: revenue * margin * 3.4 / 1e8,
      provenance: { basis: 0, from: [{ accn: 'acc-' + i }] } };
  });
  const quarters = all.slice(-keep);
  return { ticker: 'ACME', name: 'Acme <b>Inc</b>', extractorVersion: '1.0.0', source: { retrievedAt: '2026-12-01T00:00:00.000Z' },
    quote: { price: 100, source: 'Finnhub /quote', asOf: '2026-11-30T21:00:00.000Z' }, quarters, latest: quarters.at(-1),
    annual: annual ?? [{ end: '2024-12-31', revenue: 1e9 }, { end: '2025-12-31', revenue: 1.5e9 }],
    splits: { list: [], since: '2026-11-01' }, guidance: { filingDate: '2026-11-01', url: 'https://www.sec.gov/x', revenue: [
      { mid: 900, period: 'quarter', segment: false, snippet: 'revenue of $900 million' }] }, ...rest };
};
