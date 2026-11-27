# C++ Instructor

## Run locally

Install Node.js 20.19 or later in the 20.x series, or 22.12 or later, and sign in to Copilot. See the [Copilot SDK getting started guide](https://docs.github.com/en/copilot/how-tos/copilot-sdk/sdk-getting-started).

In PowerShell, from this folder:

```powershell
npm.cmd install
npm.cmd start
```

Open http://127.0.0.1:3000, enter a topic, and select **Ask your Virtual Teacher**. The topic is sent to Copilot and the response is displayed in the browser. Press Ctrl+C in the terminal to stop the server. If startup or a request fails, check the terminal for details.

For a future Container Apps deployment, set `APP_ORIGIN` to the app's exact HTTPS origin (for example `https://your-app.example.com`) and `PORT` to the container ingress target port. The server then listens on the container interface and accepts only that host and browser origin. Cloud mode also requires `COPILOT_GITHUB_TOKEN`, supplied as a secret; it does not fall back to a logged-in user. These settings do not provide user authentication; keep the deployment restricted. Without `APP_ORIGIN`, the server remains local-only and can use local Copilot sign-in.

This step does not search the lesson database, verify sources, or save lessons. Copilot session data may be retained by the local runtime.

The original terminal-only example remains available with `npm.cmd run proof`. Run the local tests with `npm.cmd test`.

## Build the container image with GitHub Actions

The manually triggered workflow in `.github/workflows/publish-image.yml` builds a Linux amd64 image and publishes it to GitHub Container Registry. It uses the workflow's `GITHUB_TOKEN`, not the Copilot token. The image includes the application and its production dependencies; it does not include local credentials or runtime data.

1. Review and commit the application files, `Dockerfile`, `.dockerignore`, and the workflow, then push them to GitHub. Do not commit credentials. The workflow must exist on the repository's default branch before it can be run manually.
2. In GitHub, open **Actions > Build and publish application image > Run workflow** and select the branch containing the application changes.
3. Check that the run succeeds and copy the image name from its summary. The tag is the source commit SHA.
4. A newly published package is private by default. To use it as the planned public image, open the package's settings and change its visibility to public. Anyone can download a public image and inspect its contents.

This only builds and publishes the image; it does not update Azure or expose the Copilot secret. The Linux runtime and a real Copilot request still need to be tested after deployment. See [GitHub's image publishing guide](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images) and [container registry documentation](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
