# How to Deploy the WhatsApp Sync POC to Railway

Since your local network blocks WhatsApp Web, hosting this POC on a cloud server (like Railway) is the easiest and most realistic way to run and test it. Follow this step-by-step guide to get it deployed in 5 minutes.

---

## Step 1: Initialize Git and Push to GitHub

Railway deploys directly from GitHub. Let's push your local `whatsapp-poc` code to a private GitHub repository:

1. Open your terminal in `d:\Leads\whatsapp-poc`.
2. Initialize a git repository:
   ```bash
   git init
   git add .
   git commit -m "Initial commit for WhatsApp POC"
   ```
3. Create a new **Private** repository on [GitHub](https://github.com/new).
4. Run the GitHub commands to link and push your repository:
   ```bash
   git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO_NAME.git
   git branch -M main
   git push -u origin main
   ```

---

## Step 2: Deploy on Railway

1. Go to [Railway.app](https://railway.app/) and sign in.
2. Click **New Project** > **Deploy from GitHub repo**.
3. Select your repository `YOUR_REPO_NAME`.
4. Click **Add Variables** and configure the following environment variables:
   *   `PHONE_NUMBER`: Your phone number with country code (e.g., `919876543210` for India, `15551234567` for US). *Do not include spaces, plus signs, or dashes.*
   *   `PORT`: `3000` (or leave empty; Baileys doesn't require an open port for the socket, but cloud providers expect a port binding).
5. Click **Deploy**.

---

## Step 3: Add Session Persistence (Important)

By default, cloud containers are ephemeral (their files reset on every redeployment). To keep your WhatsApp session active so you don't have to re-auth on restart:

1. In your Railway project dashboard, click on your service card.
2. Go to the **Settings** tab.
3. Scroll down to the **Volumes** section and click **Add Volume**.
4. Set the Mount Path to:
   ```text
   /app/auth
   ```
5. *(Optional)* You can add a second volume mounted to `/app/logs` if you want logs to persist across restarts, though the standard console output will show in the Railway dashboard log.
6. Railway will redeploy the service automatically with the persistent storage.

---

## Step 4: Link Your Phone using the Pairing Code

1. In the Railway dashboard, click on the **Deployments** tab or **Logs** tab of your service.
2. Once the app starts, look at the logs. You will see:
   ```text
   [session_a] Pairing mode enabled. Requesting code for: 919876543210
   ```
3. Wait about 5-10 seconds, and a Pairing Code will be printed in the logs:
   ```text
   ======================================================
   [session_a] PAIRING CODE GENERATED: AB12CD34
   Enter this code in your WhatsApp app under:
   Settings > Linked Devices > Link with phone number instead
   ======================================================
   ```
4. Open WhatsApp on your phone:
   *   Go to **Settings** > **Linked Devices**.
   *   Tap **Link a Device**.
   *   Tap **Link with phone number instead** (usually at the bottom of the screen).
   *   Enter the 8-character code shown in the Railway logs.
5. **Success!** Your app will pair, and Railway will automatically save the session in the persistent volume.

---

## Step 5: Test the Events
*   Send messages or make calls to the phone number linked.
*   The Railway logs will output all events as they happen!
*   If you mounted a volume for logs, they will be saved securely inside the container.
