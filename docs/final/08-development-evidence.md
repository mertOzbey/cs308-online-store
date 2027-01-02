# Final development evidence

Checked on 2 January 2027 against GitHub main `3e8a3bc` and fix branch `feature/final-support-audit-fixes`. Requirements come from Course Project.pdf, page 7. A conservative contribution window starts on 12 December, after the progress-demo day referenced in the earlier project discussion. No deadline is inferred from that window.

## Individual commits

Only non-merge commits already present on main count in this table. Author aliases are grouped. Three Codex-authored commits are excluded. Work still present only on the fix branch is excluded.

| Member | Main commits in the window | Minimum | Result |
| --- | --- | --- | --- |
| Ibrahim Mert Ozbey | 6 | 5 | Met |
| Damla Kandemir | 6 | 5 | Met |
| Bedirhan Ceylan | 19 | 5 | Met |
| Berre Ozcanak | 5 | 5 | Met, exactly at the minimum |
| Fatma Ilgin Puhur (`ilginphr`) | 18 | 5 | Met |
| Huseyin Vakkasoglu (`Huseyin`) | 17 | 5 | Met |

Repeat from a checkout with current public history.

```powershell
git fetch origin
git log --no-merges --since='2026-12-12T00:00:00+03:00' --format='%an' origin/main
```

Commit quantity alone does not prove contribution quality or understanding. No commits were split or fabricated to fill a threshold.

## Team totals

| Criterion per demo | Required | Verified evidence |
| --- | --- | --- |
| New unit cases | 25 | Frontend test declarations increase from 129 at `71cce49` to 215 on main, a net increase of 86. This branch adds nine more. Parameterized executions and backend database tests are not needed to reach the threshold. |
| New actual bug reports | 5 | SCRUM-126 through SCRUM-130. Each has reproduction, expected/actual behavior, cause, fix and regression evidence, with matching repository reports. The old progress-demo reports SCRUM-118 through SCRUM-122 are excluded. |
| Substantive sprint backlog items | 30 | Thirty-two distinct final-scope records are attached to sprints. Twenty-eight are in Sprint 5; Sprint 4 retains SCRUM-54, SCRUM-123, SCRUM-124 and SCRUM-125. The two native migration verification outcomes are SCRUM-131 (clean installation) and SCRUM-132 (populated legacy upgrade), both actually performed during this audit. |

The frontend count uses literal `test(` / `it(` declarations as a conservative comparison, not the total number of passing tests. Baseline `71cce49` is the final main revision before the cutoff. Actual branch frontend execution is 258 cases across 39 files.

The backlog inventory includes work recorded retrospectively. In particular, SCRUM-124 and SCRUM-125 describe changes delivered on 11 December. Excluding those two still leaves thirty distinct records. Do not count the same work twice across demos. SCRUM-131 and SCRUM-132 document the two genuine Prisma verification outcomes explicitly left blocked by FINAL-06. They are not invented product defects or duplicate feature tickets.

### Backlog inventory

Sprint 5 contains SCRUM-15, 24, 37-45, 47-51, 53, 55-57, 111 and 126-132. Sprint 4 contains the four records listed above. The ten previously unsprinted final-scope issues were assigned to Sprint 5 without changing their assignees or falsely declaring them complete.

An issue can meet the backlog inventory criterion while still awaiting release. Status must follow the actual merged and tested implementation. New support defects remain In Progress until the fix delivery is reviewed; completed main-branch tasks are checked independently.

## Validation and delivery boundary

The audit verified 361 backend tests on unchanged main runtime, 258 frontend tests on this branch, production build, and lint (exit 0 with 17 existing warnings). All 19 original browser scenarios passed across recorded interrupted/resumed runs and a clean five-case support recheck. An additional browser scenario passed 60 route views for guest/customer/product-manager/sales-manager/support-agent identities at 375/768/1440px. See [07-audit.md](07-audit.md) for failed-run provenance, exact commands, native migration verification and local timing limits.

GitHub main was rechecked as `3e8a3bc` on 2 January. The five fixes are committed on this branch at `2eaa56b`, pending push/review/integration. Do not describe them as released. Four additional already-completed records (SCRUM-11, 17, 36, 116) were reconciled to Done after reviewing their merged implementation and acceptance evidence. The final-scope inventory remains 20 Done and 12 In Progress; those four additional records are outside that inventory.

## Other assessment conditions

- The final demo expects all eighteen functional requirements. The implementation and test mapping is in [07-audit.md](07-audit.md).
- The project PDF gives the progress demo 40% and final demo 60% of the project grade. Within each demo it lists presentation 50%, Scrum attendance/participation 30% and development activity 20%.
- Commit minimums apply to each member. The unit-test, bug-report and backlog totals above apply to the team.
- Each member must understand and explain their contribution and design decisions. Git/Jira data cannot certify individual oral readiness or Scrum attendance.
- Quality and consistent progress matter. Meeting numeric minima does not guarantee the grade, and late or duplicate evidence must not be presented as new work.
