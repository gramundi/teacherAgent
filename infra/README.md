# Container Apps prototype infrastructure

This template creates one Consumption Container Apps environment and one externally accessible app. An IPv4 allow rule limits ingress to the address you provide. It deploys one public container image and scales the app to zero when idle, with a maximum of one replica.

The template deploys the sample image, not this project. To deploy the application image, follow the separate steps below. Do not provide a Copilot credential to an untrusted image.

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

## Manual deployment or recovery

The application uses one container for both the UI and the Node API. These instructions are for initial deployment or manual recovery. For subsequent automatic updates, see [Automatic deployment with GitHub Actions](#automatic-deployment-with-github-actions). Before continuing:

- Use a trusted published application image and copy its complete image name and commit SHA tag from the workflow summary. Make the package public for the public-image deployment described here.
- Ensure that the Container App already has a secret named `copilot-github-token`. To create it, open the Container App in the Azure portal and select **Security > Secrets > Add**. Use a fine-grained GitHub token with only the permissions needed for Copilot requests and an expiration. Follow [GitHub's token instructions](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) and [Copilot SDK authentication guidance](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate). Do not paste the token into chat, source code, a command line, or the container image.
- Confirm that the existing ingress IP allow rule includes the network from which you will access the application.

Run the following in the same PowerShell session. Stop if any command fails; do not continue to the next step until the error is resolved.

1. Select the image and check the Azure subscription and application URL:

   ```powershell
   $group = "rg-teacher-assistant-01"
   $app = "cpp-instructor"
   $image = "ghcr.io/gramundi/teacheragent:PASTE_COMMIT_SHA_HERE"

   az.cmd account show --output table
   $fqdn = az.cmd containerapp show --name $app --resource-group $group --query "properties.configuration.ingress.fqdn" --output tsv
   $appOrigin = "https://$fqdn"
   $appOrigin
   ```

   Replace the placeholder with the exact image tag. Confirm the selected subscription and URL are correct; if needed, select the subscription with `az.cmd account set --subscription <subscription-id>`.

2. Set the ingress port to the application's port. When switching from the sample, this can temporarily interrupt it:

   ```powershell
   az.cmd containerapp ingress update `
     --name $app --resource-group $group `
     --target-port 3000
   ```

3. Update the image and application environment variables together:

   ```powershell
   az.cmd containerapp update `
     --name $app --resource-group $group `
     --container-name app `
     --image $image `
     --set-env-vars "APP_ORIGIN=$appOrigin" "PORT=3000" "COPILOT_GITHUB_TOKEN=secretref:copilot-github-token" `
     --output none
   ```

   The command references the existing secret without supplying its value. It is important to use the trusted application image in this same update, not the sample image. Cloud mode requires the token and disables fallback to local credentials.

4. Open `$appOrigin` from the allowed network and submit a non-sensitive topic such as `C++ variables`. Check that the UI loads and the agent responds.

Updating the secret itself requires a revision restart or a new revision to take effect; see [Container Apps secrets](https://learn.microsoft.com/en-us/azure/container-apps/manage-secrets).

If deployment or startup fails, inspect the Container App's **Monitoring > Log stream** in the Azure portal. Select **System** for deployment errors or **Console** for application errors. Do not share token values or sensitive log contents. See [log streaming](https://learn.microsoft.com/en-us/azure/container-apps/log-streaming).

The application image installs system CA certificates for the native Copilot runtime. Without them, the runtime can report `Not authenticated` even when the token is valid; see [microsoft/copilot-sdk#2249](https://github.com/microsoft/copilot-sdk/issues/2249). That message can also have other causes, so verify authentication with a real request after deployment.

**Important:** Do not rerun the sample-image Bicep deployment after deploying the application without first adapting and validating the template. The current template does not configure the application environment variables or preserve the manually managed secret explicitly.

## Automatic deployment with GitHub Actions

The workflow requires the public image package, ingress port 3000, IP restriction, and existing `copilot-github-token` secret. It updates the image and sets the application environment variables in the same revision, referring to the existing secret without providing its value. It does not configure ingress or create the secret. Complete this setup before pushing the updated workflow to `main`:

1. In the [Microsoft Entra admin center](https://entra.microsoft.com), create an app registration for GitHub Actions. Record its **Application (client) ID** and **Directory (tenant) ID** from the overview.
2. In the registration, select **Certificates & secrets > Federated credentials > Add credential**. Choose **GitHub Actions deploying Azure resources**. Set organization to `gramundi`, repository to `teacherAgent`, entity type to **Branch**, and branch to `main`. If numeric organization and repository IDs are requested, obtain them from the [GitHub repository API](https://api.github.com/repos/gramundi/teacherAgent): use `owner.id` for the organization ID (also for a personal account) and `id` for the repository ID. Name and add the credential. Check that the generated subject contains the exact owner name and ID, repository name and ID, and `ref:refs/heads/main`; see [immutable subject format](https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-github-immutable-subjects).
3. In the Azure portal, open the existing `cpp-instructor` Container App in `rg-teacher-assistant-01`. Under **Access control (IAM) > Add role assignment**, assign **Contributor** to the app registration at this Container App's scope. Record the subscription ID from the app's overview.
4. On GitHub, open the repository's **Settings > Secrets and variables > Actions** and add repository secrets named `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID` with the respective IDs. These are not the Copilot token; leave that token only in the Container App secret.
5. Review and push the updated workflow to `main`. In **Actions > Build and deploy application**, check that tests, image publishing, Azure sign-in, and deployment succeed. Open the app from the allowed network and submit a non-sensitive topic to verify the agent.

Subsequent pushes to `main` run the workflow automatically. Manual runs must also select `main`. The workflow refuses to deploy a commit that is no longer the current `main` commit; it does not perform an external UI or Copilot smoke test because ingress is IP-restricted.

The deploy identity can update this Container App and deploy code that accesses its secrets. Restrict who can push or merge to `main`, and protect the branch and workflow accordingly. The existing IP restriction is not user authentication.

For details, see [Azure OIDC setup](https://learn.microsoft.com/en-us/azure/developer/github/connect-from-azure-openid-connect) and [federated credentials](https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-create-trust).

The secret authenticates the application to Copilot, not the user to the app. Built-in user authentication and authorization should be added before broadening access.

The template selects Azure Monitor for logs but does not configure diagnostic settings or create a Log Analytics workspace. Logs are not stored until diagnostic settings are added; real-time log streaming remains available. Scale-to-zero can add startup delay. The free grant is shared within the subscription; other Azure resources and Copilot usage may incur charges. A budget alert does not stop spending.

References: [Container Apps IP restrictions](https://learn.microsoft.com/en-us/azure/container-apps/ip-restrictions), [logging options](https://learn.microsoft.com/en-us/azure/container-apps/log-options), [billing](https://learn.microsoft.com/en-us/azure/container-apps/billing), and [secrets](https://learn.microsoft.com/en-us/azure/container-apps/manage-secrets).
