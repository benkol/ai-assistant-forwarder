# AI Assistant Forwarder: user guide

AI Assistant Forwarder sends messages from the WhatsApp chats you choose to your personal AI assistant. Your assistant then knows what's going on and can help you, for example: *"What did the family group decide about Sunday?"*

<p align="center"><img src="images/how-it-works.svg" width="520" alt="How it works: WhatsApp on your phone sends messages to the app on your computer, which keeps only the chats you turned on, adds your notes, and every 5 minutes emails new messages from your Gmail to your AI assistant. Then you can ask your assistant about them. Optionally, the assistant can send a WhatsApp for you after you approve it."></p>

You need:
- A Windows computer that is switched on most of the day (the app works while the computer is on).
- WhatsApp on your phone.
- An account with one of these assistants: **Instinct**, **Meta Muse**, **xAI Grok Bot** or **Google Gemini Spark**. (Claude Duet and OpenAI Dots are coming later.)
- A Google (Gmail) email account. Outlook and Hotmail are coming in a later update; until then you can create a free Gmail account just for this.

Setup takes about 5 minutes.

---

## 1. Install the app

1. Open the link you were sent and download **AI-Assistant-Forwarder-Setup-0.1.0.exe** (the number may be higher).
2. Double-click the downloaded file.
3. **Windows may show a blue box saying "Windows protected your PC."** This appears because the app is shared privately among friends and family and isn't registered with Microsoft. You only see it once.
   1. Click **More info** (under the text). Don't click *Don't run*.

      ![The blue "Windows protected your PC" box, with the More info link under the text](images/smartscreen-1-more-info.jpg)

   2. Check that it says **AI-Assistant-Forwarder-Setup**, then click **Run anyway**. "Unknown publisher" is expected.

      ![After clicking More info, the app name and a Run anyway button appear](images/smartscreen-2-run-anyway.jpg)

4. The app installs by itself (no questions, no admin password) and opens.

You can find it later in the **Start menu** under *AI Assistant Forwarder*, or by its icon on your desktop.

## 2. Welcome

![Welcome screen](images/01-welcome.png)

Click **Let's start**.

## 3. Link your WhatsApp

![QR code with instructions](images/02-link-whatsapp.png)

1. Open **WhatsApp** on your phone.
2. **iPhone:** tap **Settings** (bottom right). **Android:** tap the **⋮** menu (top right).
3. Tap **Linked devices**, then **Link a device**.
4. Point your phone at the code on the computer screen.

The code changes every few seconds. That's normal. If it says *The code timed out*, click **Show a new code**.

**Can't scan, or your phone says "Check your connection and try again"?** Link with your phone number instead:

1. Under the code on the computer, click **Can't scan? Link with phone number instead**.
2. Type your WhatsApp number with the country code (for example +972 54 123 4567), and click **Get a code**.
3. On your phone, go to **Linked devices** → **Link a device**, and tap **Link with phone number instead** at the bottom of the camera screen.
4. Type the 8-character code shown on the computer. WhatsApp may also show a notification asking you to enter a code; tapping it takes you to the same place.

The code changes every few minutes, so always type the one on the screen right now.

When it works you'll see a green tick:

![WhatsApp linked](images/03-linked.png)

Your phone doesn't need to stay on afterwards.

## 4. Choose your assistant

![Pick your assistant](images/04-choose-assistant.png)

Click the assistant you use, then **Continue**.

## 5. Connect your assistant

![Connect your assistant](images/05-connect.png)

**Step 1: Where to send your messages.** Type your assistant's email address and click **Save**. Where to find it:

| Assistant | Where to find its email address |
|---|---|
| Instinct | Every user has their own address ending in **@mail.instinct.com**. Ask Instinct: *"What is your email address?"* |
| Meta Muse | In the Muse app, open **Mail**. It ends in **@muse.ai** (needs a paid Muse plan). |
| Grok Bot | Ask your bot: *"Please claim an email address for yourself."* It ends in **@mail.grokbot.com**. |
| Gemini Spark | In the Gemini app: **Settings → Spark**. |

> **Instinct users** can choose to send messages into their WhatsApp chat with Instinct instead of by email. Email is better: sending lots of WhatsApp messages from your own number can get it blocked by WhatsApp.

**Step 2: Sign in to your email.** Click **Sign in with Google**. (*Sign in with Microsoft* says "coming soon" for now.) Your web browser opens; sign in and allow access. Then come back to the app.

With Google you'll see a warning first. This is expected: the app is shared privately, so it hasn't been through Google's paid review.

1. On **"Google hasn't verified this app"**, click **Advanced** (bottom left). Don't click *Back to safety*.

   ![Google's warning, with the Advanced link at the bottom left](images/google-1-advanced.jpg)

2. Click **Go to AI Assistant Forwarder (unsafe)** at the bottom.

   ![After clicking Advanced, the "Go to AI Assistant Forwarder (unsafe)" link appears](images/google-2-go-to.jpg)

3. Make sure **Send email on your behalf** is **ticked**, then click **Continue**. The app needs this to deliver your messages.

   ![Google's access screen, with "Send email on your behalf" ticked](images/google-3-allow.jpg)

The app can only *send* email for you. It can't read your inbox unless you later turn on *Send as me* (see below). You can remove its access any time in your Google Account under **Security → Your connections to third-party apps**.

> **Meta Muse users:** in the Muse app, open Mail and add the email address you just signed in with as a **verified address**. Muse ignores email from addresses that aren't verified.

**Step 3: Tell your assistant about the app.** Click **Copy message**, then paste it into a chat with your assistant (the app tells you where) and send it. You only do this once.

Click **Continue**.

## 6. Pick your chats

![Pick chats](images/06-pick-chats.png)

Turn on the switch next to each chat or group you want your assistant to see. **Everything else stays private.**

- Use the search box to find a chat.
- **Groups**, **Direct** and **Selected** narrow the list.
- To add someone who isn't in the list yet, type their number (with the country code, like +44 or +1) under **Add a person by phone number**.
- **Optional, but it helps:** under each chat you turned on, click **Add a note for your assistant** and say who it is, like *"My wife"* or *"My son's class group: the teacher posts updates for parents"*. Below the list, fill in **About you**: for example your kids' names and ages. See [Telling your assistant who's who](#telling-your-assistant-whos-who).

Click **Continue**.

## 7. Send a test

![Test sent](images/07-test.png)

Click **Send test**. After a minute or two, ask your assistant: *"Did you get a test from AI Assistant Forwarder?"*

## 8. Done

![All set](images/08-done.png)

You can close the window. The app keeps working in the background.

---

## Everyday use

### The icon next to the clock

The app lives in the **system tray** at the bottom right of your screen, next to the clock. If you don't see it, click the small **^** arrow.

- 🟢 **Green**: everything works.
- 🟡 **Yellow**: reconnecting. Usually fixes itself within a minute.
- 🔴 **Red**: WhatsApp isn't linked. Open the app and scan the code again.

Right-click the icon for **Open dashboard**, **Pause forwarding**, **Send now** and **Quit**.

### The dashboard

![Dashboard](images/09-dashboard.png)

- **Waiting to send** shows how many messages will go out next. Messages are collected and sent together every 5 minutes, and only when there's something new.
- **Send now** sends them straight away.
- **Pause forwarding** stops sending until you resume. Messages that arrive while paused are kept and sent later (up to 24 hours).

### Changing chats

Open the **Chats** tab and use the switches.

![Chats](images/10-chats.png)

### Telling your assistant who's who

Your assistant only sees chat names like *"Mom"* or *"Class 4B parents"*. A few words from you help it understand them:

- **A note on a chat:** in the **Chats** tab, click **Add a note for your assistant** (or **Edit note**) under a chat that's turned on. For example: *"My wife"*, *"My parents and my sister"*, *"My son Noa's 4th-grade class. The teacher posts updates for parents"*.
- **About you:** in the **Assistant** tab, fill in **About you** and click **Save**. For example: *"I'm married to Alex. Our kids are Noa (9, in 4th grade) and Ben (6, in kindergarten)."*

These notes go to your assistant at the top of every digest, marked as written by you, so a change counts from the next digest. Each digest only includes the notes for the chats in it. Notes are kept on your computer and sent only to your assistant.

### Switching to a different assistant

Open the **Assistant** tab and click **Switch assistant…**. Then fill in the new assistant's address and copy the new message to it. Your WhatsApp link and chosen chats stay the same.

### If something goes wrong

The app tells you if WhatsApp is unlinked, or if it can't connect for more than 30 minutes. It shows a notification on the computer and sends you an email. If the problem continues, it reminds you once a day, and it sends one message when everything works again. You can turn these alerts off in **Settings**.

Messages that arrive while your computer is off or offline are picked up when it comes back, as long as that's within 24 hours.

---

## Send as me (optional)

Some assistants can send WhatsApp messages for you, for example *"Tell the family group I'm running late."* This is **off** until you turn it on.

![Send as me](images/11-send-as-me.png)

1. Open the **Send as me** tab and turn on the switch.
2. For each chat, choose:
   - **Off**: your assistant can never send here (the default).
   - **Ask me**: you approve each message first. **Recommended.**
   - **Automatic**: sent straight away. Only use this for chats you fully trust.
3. Copy the updated message to your assistant (shown on the same page), so it knows how to ask.

When your assistant wants to send something to an **Ask me** chat, you get a notification and a message in your WhatsApp **"Message yourself"** chat, like:

> 🤖 Your assistant wants to send this to Family Group: "Running 10 minutes late". Reply **YES 3** to send it, or **NO 3** to refuse.

Reply **YES 3** (or **NO 3**) in that chat, or click **Send it** / **Don't send** in the app.

To keep you safe:
- At most 10 messages an hour (you can change this).
- Requests that arrive more than 30 minutes late are never sent.
- Requests you don't answer expire after 24 hours.
- Every request is listed under **History**.

**Why "Ask me"?** People in your chats can write things meant to trick an AI assistant. "Ask me" means nothing is sent without your OK.

*For Meta Muse, Grok Bot and Gemini Spark, turning this on asks you to sign in to Google again and allow one more permission: reading emails from your assistant. That's how the app receives its requests.*

---

## Settings

![Settings](images/12-settings.png)

- **Send new messages every … minutes**: how often messages are collected and sent (default 5).
- **Start when I sign in to Windows**: on by default, so forwarding keeps working after a restart.
- **Alerts**: notifications and emails when WhatsApp stops working.
- **Keep my Sent folder tidy** (Gmail): moves the app's own emails out of your Sent folder. **Clean up older digest emails in Sent** does the same for older ones.
- **Unlink WhatsApp**: disconnects this computer from your WhatsApp.

Updates download and install by themselves. Sometimes the app asks you to restart it.

## Uninstalling

Open **Settings → Apps → Installed apps** in Windows, find **AI Assistant Forwarder** and click **Uninstall**. You'll be asked whether to delete your data (WhatsApp link, chosen chats, sign-in and settings). Choose **No** if you might install it again.

You can also remove *AI Assistant Forwarder* from WhatsApp on your phone: **Linked devices** → tap it → **Log out**.

## Privacy

- Only the chats you switch on are forwarded, and only to the assistant you chose.
- Your WhatsApp link and email sign-in are stored encrypted on your computer, protected by your Windows account.
- The app never forwards status updates, channels, broadcast lists, your "Message yourself" chat, or your chat with your assistant.
- Nothing goes to the people who made this app.
