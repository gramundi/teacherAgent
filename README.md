# C++ Instructor

## Run locally

Install Node.js 20.19 or later in the 20.x series, or 22.12 or later, and sign in to Copilot. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) for the web-fetch server. See the [Copilot SDK getting started guide](https://docs.github.com/en/copilot/how-tos/copilot-sdk/sdk-getting-started).

In PowerShell, from this folder, install the dependencies once:

```powershell
npm.cmd install
uv venv --python 3.12 .venv
uv pip sync --require-hashes --python .venv\Scripts\python.exe fetch-requirements.txt
```

Then start the application:

```powershell
npm.cmd start
```

On macOS or Linux, use `.venv/bin/python` instead of `.venv\Scripts\python.exe` in the `uv pip sync` command, and use `npm` instead of `npm.cmd`.

Open http://127.0.0.1:3000, enter a topic, and select **Ask your Virtual Teacher**. The application loads the teaching rules and the lesson skill in draft-only mode. It retrieves C++ references from `learn.microsoft.com` or `en.cppreference.com` and requires the answer's URLs to match successfully fetched pages. This does not independently verify that every claim is correct. If sources cannot be retrieved or the skill is not used, the request fails rather than returning an unsourced lesson. Press Ctrl+C in the terminal to stop the server. If startup or a request fails, check the terminal for details.

For a future Container Apps deployment, set `APP_ORIGIN` to the app's exact HTTPS origin (for example `https://your-app.example.com`) and `PORT` to the container ingress target port. The server then listens on the container interface and accepts only that host and browser origin. Cloud mode also requires `COPILOT_GITHUB_TOKEN`, supplied as a secret; it does not fall back to a logged-in user. These settings do not provide user authentication; keep the deployment restricted. Without `APP_ORIGIN`, the server remains local-only and can use local Copilot sign-in.

The draft can be edited before selecting **Approve & Save**. Saving requires the Neon configuration below; otherwise it reports that saving is not configured. Edits are not automatically verified. The app does not search saved lessons, run the readability script, or export HTML. Copilot session data may be retained by the local runtime. Do not enter sensitive information as a topic: the topic is sent to Copilot, and reference requests are sent to the public website.

## Save approved lessons to Neon

Create a Neon project on the free plan and obtain its pooled connection string from **Connect**. It contains a password: never put it in source control, chat, logs, or command-line arguments. See [Neon connection instructions](https://neon.com/docs/connect/connect-from-any-app). Approved lesson content is stored by Neon; do not save sensitive content unless you are comfortable sending it to that provider.

For local use, in the same PowerShell window where you will run the app, enter the connection string at the masked prompt:

```powershell
$secret = Read-Host "Neon connection string" -AsSecureString
$env:DATABASE_URL = [System.Net.NetworkCredential]::new("", $secret).Password
npm.cmd start
```

After stopping the app, run `Remove-Item Env:\DATABASE_URL` to remove it from that PowerShell process. The application creates the `approved_lessons` table when the first lesson is saved. Its database role must be allowed to create the table and insert rows. Connections use certificate and hostname verification. Without `DATABASE_URL`, lesson generation still works, but saving is unavailable.

For Azure, add the connection string as a Container App secret named `neon-database-url` in **Security > Secrets**. Then add an environment variable named `DATABASE_URL` to the `app` container, with its type set to **Secret reference** and value `neon-database-url`. Save the new revision. Do not remove the existing Copilot secret or environment variables. See [Azure secrets](https://learn.microsoft.com/en-us/azure/container-apps/manage-secrets) and [environment variables](https://learn.microsoft.com/en-us/azure/container-apps/environment-variables).

After deploying the updated image, generate a non-sensitive lesson, edit it and select **Approve & Save**. In the Neon SQL Editor, check the `approved_lessons` table to confirm it was stored. The app has no user authentication; continue restricting access. Anyone with access to the app can submit approved lessons.

The original terminal-only example remains available with `npm.cmd run proof`. Run the local tests with `npm.cmd test`.

## Build and deploy with GitHub Actions

The workflow in `.github/workflows/publish-image.yml` tests the application, builds a Linux amd64 image, publishes it to GitHub Container Registry, and updates the existing Azure Container App on pushes to `main`. It uses the workflow's `GITHUB_TOKEN` to publish the image and OIDC to sign in to Azure, not the Copilot token. The image includes the application and its production dependencies; it does not include local credentials or runtime data.

Before pushing this workflow, complete the one-time Azure and GitHub setup in the [infrastructure guide](infra/README.md#automatic-deployment-with-github-actions). Then review and push changes to `main`; check the run under **Actions > Build and deploy application**. The workflow can also be run manually from `main`. Its summary includes the image tag, which is the source commit SHA.

The workflow sets the application environment variables and references the existing Copilot secret in Azure. The workflow does not test a real Copilot request; verify it from the allowed network after deployment. Public images can be downloaded and inspected by anyone. See [GitHub's image publishing guide](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images) and [container registry documentation](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
