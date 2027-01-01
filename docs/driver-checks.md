# Driver checks

A driver is approved only when Checkr says their background and driving record check is clear. Nobody can tick a box instead.

## What happens

1. Someone applies and sends their photos.
2. An admin looks at the photos and taps **Start the check**. Rapidual sends Checkr their email address, the state (CA), and the application's id.
3. They get a notification and a Checkr email. They type their Social Security and license numbers on Checkr's page. Rapidual never sees them.
4. Checkr tells `checkr-webhook` when something moves. The function checks the signature, then asks Checkr for the current status and saves it.
5. **Approve** opens when the status is clear, both dates are current, and all five photos are there. The database checks all of this again.

## What each status means

| Status | What it means | Next |
|---|---|---|
| `clear` | Finished, has a driving record, nothing canceled, no records found, or a person marked it Engage on Checkr | Approve |
| `review` | Checkr found something, or the applicant disputes it | Decide on Checkr |
| `name_mismatch` | Checkr checked someone with a different name | Send the application back |
| `incomplete` | A part was canceled, or there is no driving record in it | Look at the package on Checkr |
| `not_cleared` | Turned down on Checkr, notices sent | Decline |
| `canceled` | The invitation expired or was canceled | Start again |
| `invited`, `pending`, `suspended` | Still going | Wait |

Rapidual keeps the status and Checkr's ids. It never keeps the report or what was found, and no notification says.

Federal law (the FCRA) has steps to follow before turning someone down over a report. Checkr sends those notices, so the app won't decline someone whose check is in `review`. Ask a lawyer to confirm the process before launch.

## Turning it on (founder)

1. Open a Checkr account and pick a package that includes a **motor vehicle report**. Without one, every check comes back `incomplete`.
2. Add the webhook `https://<project>.supabase.co/functions/v1/checkr-webhook` in Checkr's developer settings, for report and invitation events.
3. Set `CHECKR_API_KEY` and `CHECKR_PACKAGE` as Supabase secrets, and deploy both functions. Use Checkr's test key first.
4. In the SQL editor: `update public.app_settings set value = '"test"' where key = 'driver_background_checks';`
5. Run one application through. Admin says the results aren't real.
6. For real drivers, switch to the live key, set `CHECKR_LIVE=true`, and set the row to `'"live"'`. A test result never approves anyone in live.

To stop, set the row to `'"off"'`. Nobody can be approved while it's off. Drivers already approved keep working.

## Photos

They sit in the private `driver-documents` bucket. Only an admin can open one, through a link that works for 60 seconds. The person who sent a photo can replace it but can't open it again.

## Licenses and insurance that end

The database reminds a driver at 30 days, 7 days, the last day, and the day after. They send the new one from **Account, Drive with Rapidual**, and an admin checks it under **Drivers**. A driver whose license or insurance has ended can't go online. A shift already running isn't cut off.

Drivers you added by hand in Supabase never applied, so there are no dates for them. They aren't reminded or stopped.
