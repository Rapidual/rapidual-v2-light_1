# Feedback from testers

A small tab sits on the right edge of every screen in a TestFlight build, signed in or not. It opens a sheet over where the person is: Problem, Idea, or Love it, a few words, and Send. The tab moves up and down. It isn't in the App Store build.

## Turn it on

After migration 0092 and the `email-problem-report` and `delete-account` functions are deployed:

```sql
update app_settings set value = '{"enabled": true}' where key = 'beta_feedback';
```

`false` turns it off. The tab goes the next time someone opens the app.

## Where it goes

1. **Your phone, right away.** Every admin gets a notification.
2. **Account, Admin, Reports, From testers.** What they said, the screen, their app version, the last errors, and a picture of the screen. Type an answer, and it goes to their notifications when you resolve it.
3. **Your email,** once the problem-report email is set up ([go-live-runbook.md](go-live-runbook.md)). It uses the same four settings, so there's nothing new to add. Reply, and it goes to them.

With no signal, a note waits on the phone and sends itself later. It's never sent twice.

## What's sent

What they typed, the screen's name, the screens before it, app version, iOS version, screen and text size, whether they were online, and the last five errors with emails and phone numbers taken out. The picture goes only if they leave its box ticked, and only from someone signed in.

It's all deleted with their account. Someone signed in can send 40 a day. Someone who isn't can send 5.

To take everything out: `select * from feedback order by created_at desc;`
