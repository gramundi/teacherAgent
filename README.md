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

This step does not search or save to the lesson database, run the readability script, request approval, or export HTML. Copilot session data may be retained by the local runtime. Do not enter sensitive information as a topic: the topic is sent to Copilot, and reference requests are sent to the public website.

The original terminal-only example remains available with `npm.cmd run proof`. Run the local tests with `npm.cmd test`.

## Build and deploy with GitHub Actions

The workflow in `.github/workflows/publish-image.yml` tests the application, builds a Linux amd64 image, publishes it to GitHub Container Registry, and updates the existing Azure Container App on pushes to `main`. It uses the workflow's `GITHUB_TOKEN` to publish the image and OIDC to sign in to Azure, not the Copilot token. The image includes the application and its production dependencies; it does not include local credentials or runtime data.

Before pushing this workflow, complete the one-time Azure and GitHub setup in the [infrastructure guide](infra/README.md#automatic-deployment-with-github-actions). Then review and push changes to `main`; check the run under **Actions > Build and deploy application**. The workflow can also be run manually from `main`. Its summary includes the image tag, which is the source commit SHA.

The workflow sets the application environment variables and references the existing Copilot secret in Azure. The workflow does not test a real Copilot request; verify it from the allowed network after deployment. Public images can be downloaded and inspected by anyone. See [GitHub's image publishing guide](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images) and [container registry documentation](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
