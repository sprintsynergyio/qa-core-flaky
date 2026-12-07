# Changelog

## 0.2.0 - 2026-12-07

History across runs, a pull request comment action, and a locator handoff for flaky selector misses.

- **Fixed:** macOS. The printed rerun command now shows `--config 'kit/playwright.config.ts'` when triage runs from the parent of the kit. It used to show only `playwright.config.ts`, because the report said `/var/...` and the working folder said `/private/var/...`. When a heal run times out or is stopped with Ctrl+C or `SIGTERM`, a heal child in its own process group is now stopped too. macOS has no `/proc`, so the tool now reads parent ids from `ps`. CI now runs `npm test` on macOS as well as Linux. On macOS a heal patch folder that is swapped for a link during the write is refused, and nothing is written. On a case-insensitive volume, `TRIAGE.json` is treated as `triage.json`, because it opens the same file.
- **Fixed:** README and package.json links that still named the previous GitHub org or the previous LinkedIn path now use `sprintsynergyio` and `sardar-usman`. The five image and clone links from the 0.1.2 npm README already point at `github.com/sprintsynergyio`. The X links stay at `@sprintsynergyhq`, the live company account. The contributor URL is `https://linkedin.com/in/sardar-usman`. The next npm publish does not carry the old GitHub org or LinkedIn path.
- **Changed:** A flaky test whose rules include `SEL-NOTFOUND`, `SEL-UNRESOLVED`, or `SEL-ZERO` is a locator handoff for qa-core-heal, even when `TIM-SLOW-LOAD` also matched. The gates that heal checks are passed for that row, so heal runs the test. A likely real bug, an environment issue, and a slow navigation that is not a locator miss stay out of that handoff. Flaky still writes the findings file. Heal still reads it. No patch is applied.
- **Docs:** The HTML example footer shows 0.2.0. The example screenshots were taken from that file in Chromium.
- **Added:** A GitHub Action at `.github/actions/triage` runs triage on a pull request report and posts one comment. The comment starts with a marker. The next run updates that comment instead of adding another. `fail-on` defaults to `findings`, which exits 2 when the report has entries. A GitHub error exits 1.
- **Added:** `triage` and `rerun` take `--history <file>`. The file records each run. A repeated run key replaces that run, so running the same reports twice writes the same bytes. Each flagged test gets a flake rate, a day count when the report has a clock, a trend (`up`, `down`, or `flat`), and a `newly-flaky` or `fixed` signal. The HTML and Markdown reports show the trend. A fixed test is listed even though it passed. Skipped runs are not counted. A history file that is not schema version 1, is not JSON, or is not a regular file makes the command exit 1.

## 0.1.2 - 2026-11-03

Windows fixes for `--heal`.

- **Fixed:** `triage --heal` now finds qa-core-heal on Windows. It used to print `qa-core-heal is not installed. No proposal was made.` even when qa-core-heal was installed, because Windows cannot start `npx` without a shell. The tool now looks for `node_modules/qa-core-heal` in the folder where you run it and in each parent folder, and starts heal's own script with Node on every OS. On macOS and Linux, `npx --no-install qa-core-heal` is still the fallback when heal is not installed there. Reported by Abdul Rafay.
- **Changed:** The default wait for the heal step is now 180 seconds instead of 60 seconds. In a Windows test with qa-core-heal 0.7.2 and one locator finding, the whole `triage --heal` command took about 57 seconds and heal run directly took about 47 seconds, so `triage --heal` sometimes refused it with `timeout` and `The re-run in the copy timed out.` `QA_CORE_HEAL_TIMEOUT_MS` can now set up to 600000 (10 minutes) instead of 120000. Reported by Abdul Rafay.
- **Changed:** Heal's `--run-timeout` now keeps back 10 percent of the time left, at least 1 second and at most 15 seconds, instead of 1 second. This gives heal time to stop its last run and write its results before flaky stops it. With the default wait, heal gets about 165 seconds.
- **Fixed:** Pressing Ctrl+C during `triage --heal` on Windows no longer leaves a `qa-core-flaky-heal-*` folder in `%TEMP%`. That folder could hold a browser profile and a heal trace from the test run. The tool now stops the heal process tree, then removes the folder with retries while Windows releases the browser's files, then exits 130. Ctrl+Break and a closed console window are handled the same way. On Windows PowerShell, `npx` runs through `npx.ps1`, so `$LASTEXITCODE` shows 1 after Ctrl+C. Node itself exits 130. When Ctrl+C stops heal before the tool sees it, the tool no longer writes a triage report with heal errors. Only a folder whose name starts with `qa-core-flaky-heal-` is removed, so test files and reports are never touched. Reported by Abdul Rafay.
- **Docs:** The README and the heal contract explain how heal is found and started, and what happens on Windows when it is not installed. The README now documents `QA_CORE_HEAL_TIMEOUT_MS`, with a Windows example, and what Ctrl+C does during `triage --heal`.
- **Docs:** The README and the model docs explain that `parse` already rewrites a path in the same home folder as the report root to a relative path, so `parse` and `parse --redact` can print the same output for a project inside the home folder. Reported by Abdul Rafay.
- **Tests:** New tests cover the stop handler for Ctrl+C, Ctrl+Break, `SIGTERM`, and `SIGHUP`, the retries for a locked folder, the cleanup when the process exits, a guard that removes only `qa-core-flaky-heal-*` folders, and a `triage --heal` run that is stopped while a slow stand-in heal holds a browser profile and a trace.
- **Tests:** New tests cover the heal lookup, parent folders, the `bin` field, a `bin` that leaves the package folder, the Windows fallback, and a full `triage --heal` run that finds heal in `node_modules`. New tests cover the 180 second default, the 10 minute limit, the `--run-timeout` reserve, and the value sent to heal when `QA_CORE_HEAL_TIMEOUT_MS` is not set. The HTML example now shows version 0.1.2.

## 0.1.1 - 2026-10-30

A Windows fix for `rerun`, plus package details and docs.

- **Fixed:** `rerun` now works on Windows. It used to stop with `spawn ... node_modules/.bin/playwright ENOENT`, because Windows cannot start that file. The tool now starts Playwright's own `cli.js` with Node on every OS. On Windows the child processes are no longer detached, so no console windows open during a rerun or a heal call, and cleanup stops the whole process tree with `taskkill /T`. The file filter on Windows now matches a backslash or a forward slash in the path, and the printed command shows that filter correctly. Reported by Abdul Rafay.
- **Changed:** The package author is now SprintSynergy (https://sprintsynergy.com), and Muhammad Usman is listed as a contributor.
- **Changed:** The printed rerun command now starts with `npx playwright test` when Playwright is installed in the folder where you run it.
- **Docs:** The README now shows version 0.1.1 and ends with a line saying who builds and maintains the project. The rerun docs explain how Playwright is found and started.
- **Tests:** New tests cover Windows file filters, the Playwright lookup, and how the rerun starts Playwright. The HTML example now shows version 0.1.1.

## 0.1.0 - 2026-10-29

First public release.

- Normalize a Playwright JSON report into one record per test, and keep every retry attempt.
- Parse a JUnit XML report. The format is detected from the file contents.
- Name a likely cause for each failed or flaky test, with evidence quoted from the error text.
- Write a triage report as JSON and Markdown. Each row has a verdict, a suggested fix, and a next step.
- Rerun failing tests with Playwright in `repeat`, `isolated`, and `in-order` modes, then merge the new attempts. This needs `@playwright/test` in the project under test.
- Write a self-contained HTML report with `--html`.
- Write a heal findings file with `--heal-findings`.
- Ask qa-core-heal for a dry run with `--heal` and store the proposal. qa-core-heal 0.4.0 or later can return a re-run-verified fix. qa-core-heal 0.3.x uses the older dry-run mode.
- Include a seeded SauceDemo demo in the repository.
- Import the parsers, cause rules, and report builders from `qa-core-flaky` in Node. The package sets `main` and `types` for this.
