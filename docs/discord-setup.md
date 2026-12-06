# Discord setup

1. **Create the app:** at <https://discord.com/developers/applications>, choose **New Application**.
2. **Configure the bot:** under **Bot**:
   1. Reset the token and copy it to `DISCORD_BOT_TOKEN`.
   2. Turn on the **Message Content Intent**, which is privileged. The bot needs it to read community messages.
   3. Leave the Server Members and Presence intents off; the bot doesn't use them.
3. **Set up OAuth2:**
   1. Copy the **Client ID** to `DISCORD_APP_ID` and the **Client Secret** to `DISCORD_CLIENT_SECRET`.
   2. Add redirect `http://localhost:4000/api/auth/callback/discord` for local use, and `https://<your domain>/api/auth/callback/discord` for production.
4. **Invite the bot:** use the dashboard onboarding page's "Add bot" link, built from `inviteUrl()` in `server/src/api/app.ts`. It requests the `bot` and `applications.commands` scopes with these permissions: View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Read Message History, Add Reactions, Embed Links, Manage Channels (to create the private approvals channel), and Manage Threads (to unarchive threads).
5. **Slash commands:** they register globally when the bot starts. They can take up to an hour to appear the first time. The commands are `/cm-optout`, `/cm-remember`, `/cm-shipped` and `/cm-status`.

## Verification past 100 servers

The Message Content intent is self-serve only while the bot is in fewer than 100 servers. Before reaching that, apply for verification in the developer portal. Explain the use case: answering community questions from the server's own docs, and tracking bug reports the server's founders approve. Apply early (PRD § 16).
