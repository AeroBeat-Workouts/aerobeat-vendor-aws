# Make nightly readiness mail actionable (esiqg)

Derrick via bb75, Dec 17. Owner 4a82 on paired review branches. Local only. No reruns, queue changes, sends, deployments or AWS operations.

Diagnosis: createNightlyAlert joins a per-run count and the first 16 failures. A report with 15,125 findings and stale queue samples prints both checked dates as though affected and buries impact in IDs. The renderer simply repeats that text. Not a lifetime count or proof of athlete failure. Default checks precede queue checks; later catalog and launch errors may be hidden. Actual unsampled causes unknown. No previous formatting fix.

1. Count stale jobs and capture affected daily dates before truncation. Format verdict, impact, owner and action in the existing text payload. Leave alert triggers unchanged.
2. Collapse escaped diagnostics in ops HTML; retain plain text at bottom. Document operator meaning here.
3. Exercise offline fixtures including the reported count, missing date, timeout and exception. Inspect real local rendered output, obtain fresh review, push and hand off sample. No installed claims.

## Local results

OK stays silent. BROKEN means a scheduled playlist is missing or unusable. AT RISK means song readiness is uncertain, preparation needs attention, or the check stopped. The affected dates reflect default daily checks, not individual workout variants. The backend team owns investigation. Clients without HTML disclosure support may show the sample at the bottom.

Coder b6e46b78-9432-4aeb-87d2-42b30cbde6b1 (verified running, then finished): fold escaped diagnostics only for internal nightly HTML. Service notification tests passed 32/32. Scheduler fixtures passed 37/37 using Node 22 registerHooks to resolve aerobeat-bsgen-service to the paired service checkout. With the unrelated sibling checkout, 36/37 passed: its queue store failed the existing Spark priority test. No queue implementation changed.

Local createNightlyAlert → renderNotificationEmail with 15,125 synthetic stale jobs showed only the summary before a closed Technical details section, containing 16 example IDs. Plain text retained them at the end. This is an illustration, not a reconstruction of unknown findings. Fresh QA 8e51b385-3dc2-409c-848c-037e0a8600d2 verified running, then reviewed service .tmp/esiqg-sample.html and both diffs. GO with a wording suggestion. Updated BROKEN to include invalid schedules, regenerated .tmp/esiqg-missing.html and confirmed 37/37 again. Fresh foreground QA checked both samples, service 062dcee and updated formatter: GO, no actionable mismatches. No live delivery or mailbox verification.
