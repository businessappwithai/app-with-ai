import type { PulumiOutput } from "./sdk";
import type { CloudProvider } from "./types";

/**
 * The parts of `@pulumi/docker` and each provider package the programs in this
 * directory use: the resource classes they construct, the lookups they call, and
 * the outputs they read, with the value types the provider documents for each.
 *
 * The packages are installed at deploy time, not by `bun install` (see sdk.ts), so
 * nothing in the workspace can import their own declarations. These are what a
 * program is checked against instead; a program that reaches for a resource, a
 * lookup or an output not listed here does not type-check, which is the prompt to
 * add it here from the provider's documentation at the version pinned in sdk.ts.
 */

/** A resource's or a lookup's input arguments: plain values or other resources' outputs. */
type Args = Record<string, unknown>;

interface ResourceOptions {
  dependsOn?: readonly object[];
}

/** A resource class, constructed with a logical name; the instance carries the outputs `O`. */
type Resource<O extends object> = new (name: string, args: Args, opts?: ResourceOptions) => O;

export interface DockerModule {
  Image: Resource<{ imageName: PulumiOutput<string> }>;
}

export interface AwsModule {
  ecr: {
    Repository: Resource<{ registryId: PulumiOutput<string>; repositoryUrl: PulumiOutput<string> }>;
    getAuthorizationTokenOutput(args: Args): PulumiOutput<{ authorizationToken: string }>;
  };
  iam: {
    Role: Resource<{ name: PulumiOutput<string>; arn: PulumiOutput<string> }>;
    RolePolicyAttachment: Resource<object>;
  };
  apprunner: {
    Service: Resource<{ serviceUrl: PulumiOutput<string> }>;
  };
}

export interface GcpModule {
  projects: {
    Service: Resource<object>;
  };
  artifactregistry: {
    Repository: Resource<{ repositoryId: PulumiOutput<string> }>;
  };
  cloudrunv2: {
    Service: Resource<{ name: PulumiOutput<string>; uri: PulumiOutput<string> }>;
    ServiceIamBinding: Resource<object>;
  };
}

/** The fields read from `listRegistryCredentialsOutput`. */
export interface RegistryCredentials {
  username?: string;
  passwords?: { value?: string }[];
}

/** The fields read from a container app's `configuration`. */
export interface ContainerAppConfiguration {
  ingress?: { fqdn?: string };
}

export interface AzureModule {
  resources: {
    ResourceGroup: Resource<{ name: PulumiOutput<string>; location: PulumiOutput<string> }>;
  };
  containerregistry: {
    Registry: Resource<{ name: PulumiOutput<string>; loginServer: PulumiOutput<string> }>;
    listRegistryCredentialsOutput(args: Args): PulumiOutput<RegistryCredentials>;
  };
  app: {
    ManagedEnvironment: Resource<{ id: PulumiOutput<string> }>;
    ContainerApp: Resource<{ configuration: PulumiOutput<ContainerAppConfiguration | undefined> }>;
  };
}

export interface OracleModule {
  identity: {
    AuthToken: Resource<{ token: PulumiOutput<string | undefined> }>;
    getAvailabilityDomainsOutput(args: Args): {
      availabilityDomains: PulumiOutput<{ name: string }[]>;
    };
  };
  core: {
    getVcnsOutput(args: Args): { virtualNetworks: PulumiOutput<{ id: string }[]> };
    getSubnetsOutput(args: Args): { subnets: PulumiOutput<{ id: string }[]> };
    getVnicOutput(args: Args): { publicIpAddress: PulumiOutput<string> };
  };
  containerengine: {
    ContainerInstance: Resource<{ vnics: PulumiOutput<{ vnicId: string }[]> }>;
  };
}

/** The provider package each cloud deploys with, as its program uses it. */
export interface ProviderModules {
  aws: AwsModule;
  gcp: GcpModule;
  azure: AzureModule;
  oracle: OracleModule;
}

export type ProviderModule<C extends CloudProvider> = ProviderModules[C];
