# Sulina academic demo catalog policy

Policy ID: sulina-academic-demo-v1. Approved by the project owner on 9 December 2026.

Sulina is a course-project simulation. The project owner explicitly approved
clearly labelled fictional Sulina store guarantee and supply information where
public research does not establish a real product's commercial warranty or
authorized distributor.

## Displayed values

- Warranty: DEMO - Sulina store guarantee: 30-day defect replacement coverage.
  Academic simulation only; not a manufacturer warranty.
- Distributor information: DEMO - Sulina Demo Supply, Istanbul, Turkey.
  Fictional course-project supplier; not an authorized brand distributor.

These values describe the fictional course store. They are not statements about
Gratis, a manufacturer, statutory consumer rights or an actual authorized brand
distribution relationship. The guarantee description is catalog demo data; it
does not add a warranty-claims workflow or change the course's refund requirements.

## Provenance rules

1. Retain all ten source-backed fields (three warranties and seven distributor
   entries) exactly as researched.
2. Keep unresolved real-world research values null, with their original sources,
   checked dates and unresolved reasons in batch-a.json and batch-b.json.
3. A row explicitly opts into this policy with demoPolicyId and demoFields.
   The synchronization command resolves only those null fields to the policy.
4. Every simulated value starts with DEMO in the normal product detail screen.
   An existing manual store value is treated as a conflict and preserved.
5. Never call a demo value verified research, a manufacturer guarantee or an
   authorized brand distributor. Source-unresolved counts remain separately
   available as researchUnresolved.
6. Fresh installs seed the complete display catalog. Existing installs run the
   normal dry-run/apply command; no database reset is required.

Current coverage: 140 products, 280 warranty/distributor display fields:
10 source-backed, 270 explicitly fictional demo fields, zero unpopulated fields.
Real-world research still has 137 unverified warranties and 133 unverified
distributors; demo coverage does not erase that fact. Teaching staff determine
acceptance of the disclosed academic simulation.


## Validation record (9 December 2026)

Base main: 5057ca7f6d7726267a1e10864383dbf319e0fbb5. Validation was executed on
the completion branch with these policy, catalog and command edits present,
before the report commit. Do not attribute these new values to unchanged base main.

- Backend: npm.cmd test, 214 passed, 0 failed.
- Frontend: npm.cmd test -- --maxWorkers=1, 150 passed, 0 failed.
- Production build passed through npm.cmd run demo:regression.
- Browser: node --test --test-concurrency=1 demo/*.test.js, 5 passed, 0 failed.
  The new catalog test checked all 140 detail API responses and both source/demo
  labels at desktop and 375px widths. Purchase order 1 and race order 2 passed.
- Focused seed/upgrade/policy tests: 4 passed, including full rollback, repeat
  apply, manual conflicts, missing serials and unchanged purchase snapshots.
- Working catalog and both research files were compared to base main: only
  intended display metadata and explicit demo policy references changed.
- Local existing-store apply changed exactly 270 metadata fields; repeat dry-run
  found zero changes, all 280 fields current and no conflicts/missing serials.
  Every other product field was compared before/after and remained identical.

The first fully parallel frontend run had 14 timeout failures; all 150 passed
with a single worker. The first parallel browser run was stopped after a successful
build and was replaced with the complete sequential 5/5 run. No claim is made that
the initial parallel run passed. Use the bounded commands above on this machine.
Normal tests used disabled or isolated SMTP, with zero real mail sent.
