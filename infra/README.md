# Container Apps prototype infrastructure

This template creates one Consumption Container Apps environment and one externally accessible app. An IPv4 allow rule limits ingress to the address you provide. It deploys one public container image and scales the app to zero when idle, with a maximum of one replica.

The template does **not** deploy this project yet. The server defaults to localhost and local Copilot sign-in. Do not deploy the current app or provide a Copilot credential to an untrusted public image. Preparing the image and server-side Copilot authentication are later steps.

## Prerequisites

- An Azure subscription and permission to create resources.
- [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli) and Bicep. Sign in with `az login` and select the intended subscription with `az account set --subscription <subscription-id>`.
- Your public IPv4 address. The template permits that single address (`/32`); update the parameter and redeploy if the address changes.
- A trusted public container image. For an infrastructure-only check, the commands below use Microsoft's sample image.

## Deploy the infrastructure

Run these commands in PowerShell from the repository root. Replace the resource group, location, and IP address before running them:

```powershell
az provider register --namespace Microsoft.App
az provider register --namespace Microsoft.OperationalInsights
az group create --name cpp-instructor-rg --location eastus

$YOUR_PUBLIC_IPV4="82.7.235.5"
az.cmd deployment group create `
  --resource-group rg-teacher-assistant-01 `
  --template-file .\infra\main.bicep `
  --parameters containerImage=mcr.microsoft.com/k8se/quickstart:latest targetPort=80 allowedClientIp=$YOUR_PUBLIC_IPV4
```

The deployment output contains `appUrl`. Open it from the allowed network; you should see [Microsoft's sample app](https://learn.microsoft.com/en-us/azure/container-apps/get-started), not the C++ Instructor UI. The template stores no Copilot credential. These commands create or update Azure resources and may incur costs.

To check the template before deploying, run:

```powershell
az bicep build --file .\infra\main.bicep --stdout
```

## Next: deploy the application

The intended design is one container serving both the static UI and the Node API on the same origin. The server supports an explicit `APP_ORIGIN` and `PORT` for container use; see the root README. Cloud mode requires `COPILOT_GITHUB_TOKEN` and disables fallback to local credentials.

After the trusted application image is built and before deploying it, create a fine-grained GitHub token with only the permissions needed for Copilot requests and an expiration. Follow [GitHub's token instructions](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) and [Copilot SDK authentication guidance](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate). Do not paste the token into chat, source code, a command line, or the container image.

In the Azure portal, open the Container App and select **Security > Secrets > Add**. Create a Container Apps secret named `copilot-github-token` and enter the token value there. Do not expose this secret to the currently deployed Microsoft sample image. The later application deployment must explicitly map `COPILOT_GITHUB_TOKEN` to that secret, set `APP_ORIGIN` and `PORT`, and keep the IP allowlist. Updating a secret requires a revision restart or a new revision to take effect; see [Container Apps secrets](https://learn.microsoft.com/en-us/azure/container-apps/manage-secrets).

The secret authenticates the application to Copilot, not the user to the app. Built-in user authentication and authorization should be added before broadening access.

The template selects Azure Monitor for logs but does not configure diagnostic settings or create a Log Analytics workspace. Logs are not stored until diagnostic settings are added; real-time log streaming remains available. Scale-to-zero can add startup delay. The free grant is shared within the subscription; other Azure resources and Copilot usage may incur charges. A budget alert does not stop spending.

References: [Container Apps IP restrictions](https://learn.microsoft.com/en-us/azure/container-apps/ip-restrictions), [logging options](https://learn.microsoft.com/en-us/azure/container-apps/log-options), [billing](https://learn.microsoft.com/en-us/azure/container-apps/billing), and [secrets](https://learn.microsoft.com/en-us/azure/container-apps/manage-secrets).
