# SCRUM-117 development evidence audit

Checked on 9 December 2026 against main 11b0ad5a53953f2fbcb27b327eee608b304a9ec6.
Source: Course Project.pdf, pages 4 and 7. This is the first progress demo; the course requires five commits per member per demo, 25 NEW unit cases per demo, five NEW bug reports per demo and 30 sprint backlog items per demo. Only the commit threshold is per member.

## Commits: conservative subset of the first demo period

Window: 24 November through 9 December 2026. This is a subset of the first-demo development period, not a lifetime count. Merge commits are excluded and aliases are grouped. All six members clear five even within this narrower window.

| Member | Non-merge commits | Five example SHAs |
| --- | ---: | --- |
| Mert | 13 | 71961fb, f58b632, d4a5da4, f522c82, be3a668 |
| Bedirhan | 17 | 184b225, 74064cc, 43c4089, 376e5bc, 2c88604 |
| Huseyin | 10 | 3418410, 5caf7f1, 2fb9e27, 24506b9, e40d01b |
| Damla | 21 | df83643, 7a212e9, 92643ed, 9e7962a, a833d5f |
| Ilgin | 22 | c320e55, 5c57776, 6d9af2d, 05b2333, 67fbf7e |
| Berre | 15 | 99e3a52, 2d78cbe, 7360e45, 5a62ea4, 5771e55 |

Reproduce: git shortlog -sne --no-merges --since="2026-11-24T00:00:00+03:00" 11b0ad5a53953f2fbcb27b327eee608b304a9ec6

## New unit cases: verified lower bound, not the suite total

Baseline before this subset: 1b894be8cc1be5decfa6107a45502d491c660348 (last commit before 24 November). Compare that tree with the audited main SHA. The following 26 distinct unit cases were absent in the baseline and introduced afterwards. Their first-addition commits are recorded below and in new-unit-tests.json. Backend DB/browser integrations are not used to meet this threshold. The 212/150 current suite totals are execution results, not a count of new tests.

| File | Case | Introduced commit/date |
| --- | --- | --- |
| backend/test/mockBankAdapter.test.js | synthetic approval card returns an approved result with a transaction reference | 309ce04 / 2026-11-25 |
| backend/test/mockBankAdapter.test.js | synthetic decline card deterministically returns a declined result and reference | 309ce04 / 2026-11-25 |
| backend/test/mockBankAdapter.test.js | missing card fields are rejected without echoing card values | 309ce04 / 2026-11-25 |
| backend/test/mockBankAdapter.test.js | replaying the same attempt returns one payment instead of creating a second one | 309ce04 / 2026-11-25 |
| backend/test/mockPaymentService.test.js | payment service takes the amount from current catalog prices and uses the v1 token contract | f3c6446 / 2026-11-25 |
| backend/test/mockPaymentService.test.js | client-supplied amounts are rejected instead of reaching the bank | f3c6446 / 2026-11-25 |
| backend/test/reviewInput.test.js | ratings must be integers from 1 to 5 | df8e6a6 / 2026-11-30 |
| backend/test/reviewInput.test.js | comments are trimmed, non-empty, bounded and well-formed text | df8e6a6 / 2026-11-30 |
| backend/test/reviewInput.test.js | a rating and a comment can be sent together or separately | df8e6a6 / 2026-11-30 |
| backend/test/reviewInput.test.js | the customer comes from the session, so identity fields in the body are rejected | df8e6a6 / 2026-11-30 |
| backend/test/reviewInput.test.js | product ids are positive 32-bit integers | df8e6a6 / 2026-11-30 |
| backend/test/invoiceData.test.js | the v1 purchase snapshot becomes the shared screen and PDF invoice data | 77cf6ef / 2026-11-27 |
| backend/test/invoiceData.test.js | invoice money uses exact half-up rounding without binary floating point | 77cf6ef / 2026-11-27 |
| backend/test/invoiceData.test.js | a later catalog price change cannot change the screen invoice | 77cf6ef / 2026-11-27 |
| backend/test/invoiceData.test.js | the persisted invoice number stays stable across data reads | 77cf6ef / 2026-11-27 |
| backend/test/checkoutContract.test.js | shared checkout cases use distinct attempts on the same two-product cart | 7df45a2 / 2026-11-25 |
| backend/test/checkoutContract.test.js | the live mock adapter accepts the payment tokens from the v1 contract | 7cfcee4 / 2026-11-25 |
| backend/test/checkoutContract.test.js | the purchase snapshot reconciles in kuruş and identifies the delivery | 7df45a2 / 2026-11-25 |
| backend/test/checkoutContract.test.js | shared examples match the mounted session and cart routes | 7df45a2 / 2026-11-25 |
| frontend/src/utils/deliveryStatus.test.js | advances processing to in-transit then delivered | 13923e1 / 2026-12-02 |
| frontend/src/utils/deliveryStatus.test.js | labels statuses and next actions for the admin UI | 13923e1 / 2026-12-02 |
| frontend/src/api/orders.test.js | lists the signed-in customer orders from GET /api/orders | c66abdc / 2026-12-02 |
| frontend/src/api/orders.test.js | loads one order detail for invoice navigation | c66abdc / 2026-12-02 |
| frontend/src/api/orders.test.js | surfaces auth failures so the history page can send the user to login | c66abdc / 2026-12-02 |
| frontend/src/api/checkout.test.js | posts checkout payloads with session credentials | d6696af / 2026-11-26 |
| frontend/src/api/checkout.test.js | returns decline bodies without throwing | d6696af / 2026-11-26 |

Verify any row with git diff BASE MAIN -- FILE and git log --reverse -S "test declaration" MAIN -- FILE.

## Bug reports: FAIL / evidence gap

Project-wide Jira query returned 112 issues across both complete pages. Zero issues have type Bug and none of the summaries identify a separate bug report. GitHub issue list --state all returned []. Consequently zero independently identifiable formal bug reports were verified against the required five. Defect fixes and a passing test suite are not substitutes for reports. Historical valid reports elsewhere may exist, but no such source was provided. Do not fabricate reports or backdate entries to meet the threshold.

## Sprint backlog: PASS for quantity, quality caveats

Jira query in sprint-evidence.json returned 55 non-epic issues assigned to a sprint, with isLast=true. Excluding duplicate planning cards SCRUM-83/SCRUM-85 and this unmerged SCRUM-117 leaves 52 independently named candidates, above 30. These were created during the first-demo project period. Source items SCRUM-61 through SCRUM-109 and SCRUM-112 through SCRUM-116 are preserved in the snapshot.

This proves current sprint membership and creation dates; it does not reconstruct the original date of sprint assignment or certify meeting attendance, estimation quality or teacher acceptance. Some historical Jira Done statuses were changed administratively; status alone is not implementation evidence. Duplicate planning and implementation cards must not both be presented as separate delivered work.

## Remaining gates

- Requirement 9: 137 missing warranty fields and 133 missing distributor fields; every one of the 140 catalog products has at least one unresolved field. See metadata-gaps.csv and the two research batches.
- Five genuine bug-report records and their reproduction/expected/actual/fix evidence remain unverified.
- Course participation, consistent timing and individual understanding of code require human evidence; commit and ticket counts do not certify them.
- Do not mark SCRUM-117 or overall progress-demo readiness fully accepted solely because automated tests pass.


## Follow-up recorded later on 9 December 2026

The earlier zero-report finding above is the historical audit snapshot, before
reports were created. Five distinct already-fixed defects have now been
retrospectively documented and reverified as SCRUM-118 through SCRUM-122.
See [the report index](../../docs/bug-reports/README.md) for reproduction, affected
sources, original fixes and current checks. They are Task records with bug-report
labels because this Jira project has no Bug type.

This supplies five concrete reports today; it does not establish that five
reports were filed when the defects were originally found. One concerns test
infrastructure. Teaching staff still determine timing/quality eligibility.
Requirement-9 data gaps remain open. No fix date or report date was backdated.


## Owner-approved demo metadata completion - 9 December 2026

After the historical audit, the project owner explicitly approved clearly labelled
fictional Sulina guarantee and supply data for the academic store. See
[the policy](../../docs/catalog-demo-policy.md).

All 140 products now have populated warranty and distributor display fields:
10 source-backed fields are unchanged and 270 fields explicitly start with DEMO.
The research files retain their original null values, source URLs, checked dates
and reasons. Each unresolved field opts into sulina-academic-demo-v1 separately.
The synchronization report distinguishes display unresolved from researchUnresolved.

This completes display-data coverage under the approved simulation scope, not
real-world distributor/warranty verification. The original 137/133 source gaps
remain in metadata-gaps.csv with their demo-coverage status. Teacher acceptance
of the disclosed policy and retrospective bug reports is not asserted.

Fresh installs receive the complete catalog through the existing seed. Existing
installs must run db:sync-catalog-metadata --dry-run, then --apply, without resetting
the database. Stock, price, product IDs, sales counts and purchase snapshots are
protected. The additional catalog browser check verifies all 140 product detail
API responses and visible demo labels on desktop/mobile.
