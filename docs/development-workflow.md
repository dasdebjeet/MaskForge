# Development and release workflow

This policy applies to every maskforge feature, bug fix, refactor, and release. A change is not complete when its code is merely written or its PR is merged; it is complete only after the relevant automated checks and deployed-environment verification have passed.

## Branch model

- `main` is the production branch.
- `development` is the integration and preview branch.
- Create one focused feature or fix branch from the latest `development` commit.
- Do not commit directly to `main` or `development`.
- Open feature PRs into `development`. Promote `development` to `main` through a separate release PR.
- Do not force-push shared branches or bypass failing/pending checks.

## Required feature lifecycle

1. **Plan and isolate.** Identify the expected behavior, affected areas, and regression risks. Create a focused branch from the latest `development`.
2. **Implement.** Keep the change scoped. Update `CHANGELOG.md` for meaningful product changes and update the relevant documentation when behavior, data contracts, or workflows change.
3. **Validate locally.** Before opening a PR, run:
   ```bash
   npm ci
   npm run typecheck
   npm run build
   npm run test:e2e
   ```
   Run any additional targeted tests relevant to the touched code. If a command cannot be run locally, state that explicitly in the PR; do not imply it passed.
4. **Open a PR to `development`.** Describe the user-visible change, implementation, risks, tests run, and any manual QA still needed. Review the complete diff for unrelated changes, accessibility, responsive behavior, data migration/persistence, and destructive-operation safety.
5. **Wait for CI.** The TypeScript/production-build workflow is the standard application-code PR check. The Annotation Studio Chromium suite is opt-in: run it when annotation interactions change or when a major site-wide/release validation calls for it, using the `run-browser-tests` PR label or manual workflow dispatch. A pending or failed relevant check is not a pass. For this release, the Chromium suite has been triggered and must complete successfully before promotion.
6. **Merge to `development`.** Merge only after review and successful checks. Do not promote a feature directly to `main`.
7. **Verify the development preview.** Wait for the Pages deployment workflow to succeed. Open the deployed preview and exercise the changed workflow in a real browser, including relevant empty, loading, success, error, and responsive states. Verify persistence and navigation where applicable. Record what was actually checked and any remaining limitations.
8. **Release via PR.** Once the intended set of changes is verified in `development`, open a PR from `development` to `main`. Review the release diff and confirm the latest development commit is the one being promoted.
9. **Run production checks and merge.** Wait for TypeScript/build and browser checks on the release PR. Merge only when all relevant checks pass and the PR is mergeable.
10. **Verify production.** Wait for the `main` Pages deployment to complete successfully. Smoke-test the production URL and the released critical paths. If deployment or smoke tests fail, investigate and prepare a corrective PR; do not assume a successful merge means a successful release.

## Validation expectations

| Change type | Minimum validation |
|---|---|
| TypeScript / application code | Typecheck, production build, relevant automated tests |
| Annotation Studio interaction | Chromium browser tests plus targeted interaction checks |
| Dataset / IndexedDB changes | Migration, persistence, membership/isolation, deletion-safety checks |
| UI / CSS / responsive changes | Build and browser tests; inspect desktop, tablet and mobile layouts in preview |
| Export / import changes | Validate generated files, metadata, round-trip behavior and failure cases |
| Workflow / configuration changes | Review trigger/permissions/concurrency behavior and confirm the affected Actions run |
| Documentation-only changes | Review links, commands and accuracy; CI may be skipped |

## PR completion checklist

- [ ] Branch was created from the latest `development`.
- [ ] PR is focused and targets the correct branch.
- [ ] Changelog and relevant documentation are updated.
- [ ] Typecheck and production build passed.
- [ ] Relevant automated/browser tests passed.
- [ ] Diff and regression risks were reviewed.
- [ ] Development preview deployment succeeded.
- [ ] Changed workflow was manually verified in the preview.
- [ ] Release PR checks passed before promotion.
- [ ] Production deployment and smoke test succeeded.

## Reporting rule

Report the exact commit and links for the PR, CI runs, and deployment. Distinguish automated test results from manual browser QA. Never describe a pending run as passed, a build as a browser test, or a merge as a completed deployment.
