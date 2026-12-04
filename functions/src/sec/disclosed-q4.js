// Fourth-quarter diluted EPS and diluted weighted-average shares exactly as the company
// disclosed them in its earnings release (8-K Item 2.02, Exhibit 99.1; GAAP, "three months
// ended"). 10-Ks no longer tag these in XBRL, and Q4 EPS must NOT be computed as
// FY EPS - (Q1+Q2+Q3): the share count differs per quarter.
// Update once a year per company after its Q4 release. Companies not listed here have no
// Q4 EPS (null), never an approximation. Keyed by SEC CIK; values as of the cited filing,
// so a later stock split is applied by the same filed-date rule as XBRL facts.
'use strict';

const M = 1e6;
const r = (filed, accn, rows) => rows.map(([end, epsDiluted, sharesM]) => ({ end, epsDiluted, dilutedShares: Math.round(sharesM * M), filed, accn }));

export const DISCLOSED_Q4 = {
  1045810: [ // NVDA
    ...r('2026-02-25', '0001045810-26-000019', [['2026-01-25', 1.76, 24432]]),
    ...r('2025-02-26', '0001045810-25-000021', [['2025-01-26', 0.89, 24706], ['2024-01-28', 0.49, 24900]])],
  1730168: [ // AVGO
    ...r('2025-12-11', '0001730168-25-000116', [['2025-11-02', 1.74, 4889]]),
    ...r('2024-12-12', '0001730168-24-000125', [['2024-11-03', 0.90, 4828], ['2023-10-29', 0.83, 4268]])],
  1321655: [ // PLTR
    ...r('2026-02-02', '0001321655-26-000004', [['2025-12-31', 0.24, 2573.497]]),
    ...r('2025-02-03', '0001321655-25-000007', [['2024-12-31', 0.03, 2528.279], ['2023-12-31', 0.04, 2357.742]])],
  1751008: [ // APP (total: continuing + discontinued operations)
    ...r('2026-02-11', '0001751008-26-000005', [['2025-12-31', 3.24, 339.898]]),
    ...r('2025-02-12', '0001751008-25-000006', [['2024-12-31', 1.73, 346.423848], ['2023-12-31', 0.49, 347.492545]])],
  1818874: [ // SOFI
    ...r('2026-01-30', '0001818874-26-000008', [['2025-12-31', 0.13, 1346.110]]),
    ...r('2025-01-27', '0001818874-25-000006', [['2024-12-31', 0.29, 1151.047], ['2023-12-31', 0.02, 1029.303]])],
  1807794: [ // CRDO
    ...r('2026-06-01', '0001628280-26-039474', [['2026-05-02', 0.88, 192.681]]),
    ...r('2025-06-02', '0001628280-25-028827', [['2025-05-03', 0.20, 182.119], ['2024-04-27', -0.06, 163.677]])],
  1819994: [ // RKLB
    ...r('2026-02-26', '0001819994-26-000012', [['2025-12-31', -0.09, 572.518399]]),
    ...r('2025-02-27', '0001628280-25-008658', [['2024-12-31', -0.10, 501.748897], ['2023-12-31', -0.10, 486.959454]])]
};

export const disclosedQ4 = cik => DISCLOSED_Q4[Number(cik)] ?? [];
