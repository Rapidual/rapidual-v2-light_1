# One app: Rapidual

Rapidual used to be two apps. Since release 1.0 it is one, with four modes.

| Mode | Who sees it | Tabs |
| --- | --- | --- |
| Customer | Everyone | Home, Shop, Orders, Account. Drivers and admins also see Driver |
| Drive | `profiles.is_driver` | Drive, Earnings, Account |
| WashHQ | `profiles.is_washhq` or `is_admin` | Intake, Account |
| Admin | `profiles.is_admin` | Assign, Reports, Account |

Account shows a switch for each mode the person has. The app reopens in the last mode used, as long as they still have that job.

## Rules

- **Roles come from the server.** The app can't set them (migration 0037), and hiding a mode is only a courtesy. Row security and the functions check every request.
- **The last answer is kept on the phone**, so launch doesn't wait for the network. Another account on the same phone starts as a customer.
- **Permissions are asked where they're needed.** Background location is asked for only when an approved driver taps Go online. A customer's app never mounts that code.
- **An online driver who switches to ordering keeps sharing location.** Going offline, or signing out, stops it.

## Where things are

| Path | What |
| --- | --- |
| `apps/consumer/app/(tabs)` and the screens beside it | Customer |
| `app/(drive)`, `app/(washhq)`, `app/(admin)` | Staff modes. The folder names aren't part of the address, so `/stop/…` in a push still works |
| `src/staff` | Code only staff screens use |
| `src/lib/modes.ts`, `src/store/roles.ts` | Who may open what |
| `packages/ui` ThemeProvider | Staff modes are dark. Themes can sit inside each other |

The folder is still `apps/consumer`, because the EAS project, the bundle ID `com.rapidual.consumer`, and the TestFlight build numbers belong to it.

## If you installed Rapidual Driver

1. Finish your shift and go offline in the old app.
2. Update Rapidual and sign in with the same email.
3. Open the **Driver** tab, or Account and tap **Drive**. Your route, scans and earnings are there. They were always on the server.
4. Turn on notifications and location when it asks. Those are set per app, so the old answers don't carry over.
5. Delete Rapidual Driver. Until you do, you get each push twice.

## Retiring the old app

The code is gone from this repo, and `scripts/preflight-invariants.mjs` fails if a second driver app comes back. When every driver has moved:

- App Store Connect: remove testers from Rapidual Driver (`com.rapidual.driver`) and expire its last build.
- Expo: archive the `rapidual-driver` project. Don't delete it until the last build has expired.

Nothing on the server changes. Old driver builds keep working until then, apart from the wash preferences on a stop (migration 0046).
