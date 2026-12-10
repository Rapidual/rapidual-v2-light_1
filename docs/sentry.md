# Sentry

Crash and error reporting stays off until the values below exist. No Sentry account is set up yet. With the variables unset, the apps do not initialize Sentry and the edge functions do not import it.

## What to create

In the Sentry organization **`rapidual`**:

| Project | Platform | Used by |
| --- | --- | --- |
| `consumer` | React Native | `apps/consumer` |
| `driver` | React Native | `apps/driver` |
| `edge-functions` | Deno (or Node) | Supabase Edge Functions |

Then collect:

1. The DSN for `consumer`.
2. The DSN for `driver`.
3. The DSN for `edge-functions`.
4. One organization auth token with scopes **`project:releases`** and **`org:read`**. Source map upload uses this token. Do not put it in the app binary.

## Where each value goes

### EAS environment variables

`apps/consumer` and `apps/driver` are separate EAS projects. Set the variables on each project. The build profiles use the EAS environments `development`, `preview`, and `production`.

| Name | Where | Value |
| --- | --- | --- |
| `EXPO_PUBLIC_SENTRY_DSN` | EAS env on **each** app, for `development`, `preview`, and `production`. Plaintext or sensitive. Expo inlines it at build time. | That app's DSN: the `consumer` project DSN on the consumer EAS project, the `driver` project DSN on the driver EAS project. |
| `SENTRY_AUTH_TOKEN` | EAS env on **both** app projects, visibility **sensitive**, for `preview` and `production` (any build that should upload source maps). It is not `EXPO_PUBLIC_`, so it is not bundled. | The organization auth token (`project:releases` + `org:read`). |

```bash
cd apps/consumer
eas env:create --name EXPO_PUBLIC_SENTRY_DSN --value "<consumer DSN>" --environment production --environment preview --environment development --visibility sensitive
eas env:create --name SENTRY_AUTH_TOKEN --value "<org auth token>" --environment production --environment preview --visibility sensitive

cd ../driver
eas env:create --name EXPO_PUBLIC_SENTRY_DSN --value "<driver DSN>" --environment production --environment preview --environment development --visibility sensitive
eas env:create --name SENTRY_AUTH_TOKEN --value "<org auth token>" --environment production --environment preview --visibility sensitive
```

The Sentry environment tag is the EAS build profile (`development`, `preview`, or `production`). Release is `{bundle id}@{app version}+{build number}` and dist is the build number.

If `SENTRY_AUTH_TOKEN` is absent when EAS prebuilds, source map upload is turned off for that build and the build still succeeds. Set the token and rebuild to upload maps. Session replay is not enabled.

### Supabase function secret

| Name | Where | Value |
| --- | --- | --- |
| `SENTRY_DSN_FUNCTIONS` | Supabase secret for the hosted project. | The DSN for the `edge-functions` project. |

```bash
supabase secrets set SENTRY_DSN_FUNCTIONS="<edge-functions DSN>"
```

`stripe-*` and `send-push` report from their existing catch paths only when this secret is set. The HTTP status and body stay the same.

Do not commit DSNs or the auth token. Names only live in `.env.example`.
