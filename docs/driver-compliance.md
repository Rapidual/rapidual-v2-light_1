# Driver onboarding and California Prop 22

Rapidual's Orange County drivers are covered by California Proposition 22. This engine keeps the earnings floor, healthcare stipend progress, document expiry, and Checkr status in one place. The live switch is `app_settings.driver_compliance_prop22`, and it ships as `{"enabled": false}`.

Have California counsel review the final Prop 22 terms, notices, and stipend amounts before turning the switch on or sending live driver offers under this gate.

## What the engine computes

`packages/driver-compliance` is the source of the math.

- **14-day earnings floor.** For each day in the period it takes engaged minutes and engaged miles, looks up the rate in force that day, and adds 120% of the applicable Orange County or California minimum wage plus the engaged-mile reimbursement. Base pay is compared with that floor. Tips are paid in full and are excluded from the guaranteed floor. A shortfall is the Prop 22 top-up.
- **Rate table.** `prop22_rate_schedules` is effective-dated. A January 1 wage or mileage change is a new row. No code rewrite is required. Statewide `CA` rows carry the Treasurer mile rate. A city row can raise the local minimum wage when it is higher.
- **Healthcare stipend.** Average weekly engaged hours across the calendar quarter: 15 or more hours a week is the 50% tier, 25 or more is the 100% tier.
- **Documents.** Driver's license, auto insurance, W-9, and Checkr status decide `eligible_to_drive`. Warnings fire at 30, 14, and 7 days, and on the day after a document ends. When enforcement is on, an expired or unverified driver cannot receive live offers.
- **Statements.** `driver-prop22-calc` returns JSON, Markdown, or CSV with base pay, tips, engaged time and miles, any Prop 22 adjustment, and healthcare progress.

## Updating Prop 22 rates each year

1. Read the new California minimum wage from DIR and the new Prop 22 mile rate from the State Treasurer.
2. Close the prior row by setting `effective_to` to December 31 of the ending year, if it is still open.
3. Insert a new `CA` row and an `orange_county` row with `effective_from` on January 1, the new `min_wage_cents` and `mile_cents`, and a `source` note that names the publication.
4. If an Orange County city adopts a higher local minimum wage, insert a city `jurisdiction` row for those dates. The calculator uses the higher of the local and statewide wage, and the statewide mile rate.

Do not edit a finalized `driver_prop22_periods` row to apply a later rate. Recalculate only an open period.

## Checkr webhooks

The existing `checkr-webhook` function still updates the application check used at approval. `driver-checkr-webhook` writes the onboarding table `driver_background_checks`.

1. In Checkr, add `https://<project>.supabase.co/functions/v1/driver-checkr-webhook` for report and invitation events.
2. Set `CHECKR_WEBHOOK_KEY` (or `CHECKR_API_KEY` if Checkr signs with that key) as a Supabase secret. The function checks `X-Checkr-Signature` as HMAC-SHA256 of the exact body.
3. Store the candidate id on `driver_background_checks` when the check starts. The webhook matches that id, ignores a replay of the same event id, and refuses an older event that arrives late.
4. Deploy with JWT verification off for this function. Checkr does not send a Supabase user token. The HMAC check is what authenticates the call.

Rapidual stores Checkr ids and a status. It never stores the report, a Social Security number, or a license number.

## Turning it on

1. Confirm counsel has reviewed the Prop 22 floor, tip exclusion, healthcare tiers, and driver notices.
2. Confirm every active driver has verified license, insurance, W-9, and a clear Checkr status.
3. In the SQL editor: `update public.app_settings set value = '{"enabled": true}' where key = 'driver_compliance_prop22';`
4. Calculate one closed 14-day period with `driver-prop22-calc` and read the statement before any top-up is paid.

To stop, set the value back to `{"enabled": false}`. While it is off, `driver_compliance_may_receive_offers` does not block offers.
