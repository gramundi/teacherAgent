targetScope = 'resourceGroup'

@description('Azure region for the Container Apps environment and app.')
param location string = resourceGroup().location

@description('Name of the Container Apps environment.')
param environmentName string = 'cpp-instructor-env'

@description('Name of the Container App.')
param appName string = 'cpp-instructor'

@minLength(1)
@description('Public container image to deploy. This image must listen on targetPort.')
param containerImage string

@minValue(1)
@maxValue(65535)
@description('HTTP port on which the image listens.')
param targetPort int = 80

@minLength(7)
@maxLength(15)
@description('Your public IPv4 address, without CIDR notation. Access is restricted to this address.')
param allowedClientIp string

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: environmentName
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'azure-monitor'
    }
    workloadProfiles: [
      {
        name: 'Consumption'
        workloadProfileType: 'Consumption'
      }
    ]
  }
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        allowInsecure: false
        targetPort: targetPort
        transport: 'auto'
        ipSecurityRestrictions: [
          {
            name: 'prototype-client'
            action: 'Allow'
            ipAddressRange: '${allowedClientIp}/32'
          }
        ]
      }
    }
    template: {
      containers: [
        {
          name: 'app'
          image: containerImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 1
      }
    }
  }
}

output appUrl string = 'https://${app.properties.configuration.ingress.fqdn}'
