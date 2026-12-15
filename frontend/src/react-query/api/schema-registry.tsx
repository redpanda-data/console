import { ConnectError } from '@connectrpc/connect';
import {
  useQueryClient,
  useMutation as useTanstackMutation,
  useQueries as useTanstackQueries,
  useQuery as useTanstackQuery,
} from '@tanstack/react-query';
import { api } from 'state/backend-api';
import type {
  SchemaRegistryCompatibilityMode,
  SchemaRegistryCompatibilityModeRead,
  SchemaRegistryCompatibilityModeWithDefault,
  SchemaRegistryMode,
  SchemaRegistryModeRead,
  SchemaRegistryModeWithDefault,
  SchemaRegistrySubject,
  SchemaRegistrySubjectDetails,
  SchemaVersion,
} from 'state/rest-interfaces';
import { formatToastErrorMessageGRPC } from 'utils/toast.utils';

import {
  createdSchemaSchema,
  parseRegistryCompatibility,
  parseRegistryContexts,
  parseRegistryMode,
  parseRegistrySubjects,
  parseRegistryUsages,
  referencedBySchema,
  schemaTypesResponseSchema,
  schemaValidationSchema,
  subjectDetailsSchema,
} from '../../api/schema-registry-contract';
import { config } from '../../runtime-config';
import { isNonEmptyString } from '../../utils/string-utils';

// Stale time constants for consistent cache behavior
// const STALE_TIME_SHORT = 10_000; // 10 seconds
const STALE_TIME_MEDIUM = 30_000; // 30 seconds
// const STALE_TIME_LONG = 60_000; // 60 seconds

export type SchemaRegistryContextResponse = {
  name: string;
  mode: SchemaRegistryModeRead;
  compatibility: SchemaRegistryCompatibilityModeRead;
};

export const useSchemaRegistryContextsQuery = (enabled = true) =>
  useTanstackQuery<SchemaRegistryContextResponse[]>({
    queryKey: ['schemaRegistry', 'contexts'],
    queryFn: async () => {
      const response = await fetch(`${config.restBasePath}/schema-registry/contexts`, {
        headers: {
          ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
        },
        method: 'GET',
      });
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`Failed to fetch schema registry contexts (${response.status}): ${body}`);
      }
      const data: unknown = await response.json();
      return parseRegistryContexts(data);
    },
    enabled,
    refetchOnMount: true,
    staleTime: STALE_TIME_MEDIUM,
  });

export const useListSchemasQuery = () =>
  useTanstackQuery<SchemaRegistrySubject[]>({
    queryKey: ['schemaRegistry', 'subjects'],
    queryFn: async () => {
      const response = await fetch(`${config.restBasePath}/schema-registry/subjects`, {
        headers: {
          ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
        },
        method: 'GET',
      });

      if (!response.ok) {
        throw new Error('Failed to fetch schema subjects');
      }

      return parseRegistrySubjects(await response.json());
    },
    refetchOnMount: true,
  });

export const useSchemaModeQuery = () =>
  useTanstackQuery<SchemaRegistryMode | null>({
    queryKey: ['schemaRegistry', 'mode'],
    queryFn: async () => {
      const response = await fetch(`${config.restBasePath}/schema-registry/mode`, {
        method: 'GET',
        headers: {
          ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        throw new Error('Failed to fetch schema mode');
      }

      return parseRegistryMode(await response.json());
    },
    refetchOnMount: true,
  });

export const useSchemaCompatibilityQuery = () =>
  useTanstackQuery<SchemaRegistryCompatibilityMode | null>({
    queryKey: ['schemaRegistry', 'compatibility'],
    queryFn: async () => {
      const response = await fetch(`${config.restBasePath}/schema-registry/config`, {
        method: 'GET',
        headers: {
          ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        throw new Error('Failed to fetch schema compatibility');
      }

      return parseRegistryCompatibility(await response.json());
    },
    refetchOnMount: true,
  });

const fetchSchemaDetails = async (subjectName: string): Promise<SchemaRegistrySubjectDetails> => {
  const response = await fetch(
    `${config.restBasePath}/schema-registry/subjects/${encodeURIComponent(subjectName)}/versions/all`,
    {
      method: 'GET',
      headers: {
        ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
      },
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to fetch schema details for ${subjectName}`);
  }

  return subjectDetailsSchema.parse(await response.json());
};

export const useSchemaDetailsQuery = (subjectName?: string, options?: { enabled?: boolean }) =>
  useTanstackQuery<SchemaRegistrySubjectDetails>({
    queryKey: ['schemaRegistry', 'subjects', subjectName, 'details'],
    queryFn: () => fetchSchemaDetails(subjectName ?? ''),
    staleTime: STALE_TIME_MEDIUM,
    refetchOnMount: true,
    enabled: options?.enabled !== false && subjectName !== '',
  });

/**
 * Fetches details (type, compatibility, mode, latest version) for many subjects at once.
 * Shares the same query key/cache as {@link useSchemaDetailsQuery}, so row-level consumers
 * reuse these entries instead of firing duplicate requests. Enables list-wide filtering by
 * type/compatibility, which requires every subject's details to be available up front.
 */
export const useSchemaDetailsByNameQuery = (subjectNames: string[]) => {
  const results = useTanstackQueries({
    queries: subjectNames.map((name) => ({
      queryKey: ['schemaRegistry', 'subjects', name, 'details'],
      queryFn: () => fetchSchemaDetails(name),
      staleTime: STALE_TIME_MEDIUM,
      enabled: name !== '',
    })),
  });

  const detailsByName: Record<string, { data?: SchemaRegistrySubjectDetails; isLoading: boolean }> = {};
  for (const [index, name] of subjectNames.entries()) {
    const result = results[index];
    detailsByName[name] = { data: result?.data, isLoading: result?.isLoading ?? false };
  }

  return detailsByName;
};

export type { SchemaRegistryMode, SchemaRegistryModeWithDefault } from 'state/rest-interfaces';

export const SchemaRegistryModes = {
  DEFAULT: 'DEFAULT',
  READWRITE: 'READWRITE',
  READONLY: 'READONLY',
  IMPORT: 'IMPORT',
} as const satisfies Record<string, SchemaRegistryModeWithDefault>;

export const useUpdateGlobalModeMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<unknown, Error, SchemaRegistryMode>({
    mutationFn: async (mode: SchemaRegistryMode) => {
      const response = await fetch(`${config.restBasePath}/schema-registry/mode`, {
        method: 'PUT',
        headers: {
          ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ mode }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to update global mode');
      }

      const data: unknown = await response.json();
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['schemaRegistry', 'mode'], exact: false });
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'update',
        entity: 'global mode',
      });
    },
  });
};

export const useUpdateGlobalCompatibilityMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<unknown, Error, SchemaRegistryCompatibilityMode>({
    mutationFn: async (mode: SchemaRegistryCompatibilityMode) => {
      const response = await fetch(`${config.restBasePath}/schema-registry/config`, {
        method: 'PUT',
        headers: {
          ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ compatibility: mode }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to update global compatibility mode');
      }

      const data: unknown = await response.json();
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['schemaRegistry', 'compatibility'], exact: false });
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'update',
        entity: 'global compatibility mode',
      });
    },
  });
};

async function readSchemaRegistryResponse(response: Response, failureMessage: string): Promise<unknown> {
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(errorText || failureMessage);
  }

  const data: unknown = await response.json();
  return data;
}

// Deleting a subject's or context's own setting makes it inherit the global one again (`DEFAULT`).
async function resetSchemaRegistrySetting(path: string, failureMessage: string): Promise<unknown> {
  const response = await fetch(`${config.restBasePath}/schema-registry/${path}`, {
    method: 'DELETE',
    headers: {
      ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
    },
  });
  return readSchemaRegistryResponse(response, failureMessage);
}

async function putSchemaRegistrySetting(path: string, body: object, failureMessage: string): Promise<unknown> {
  const response = await fetch(`${config.restBasePath}/schema-registry/${path}`, {
    method: 'PUT',
    headers: {
      ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return readSchemaRegistryResponse(response, failureMessage);
}

export const useUpdateSubjectCompatibilityMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<unknown, Error, { subjectName: string; mode: SchemaRegistryCompatibilityModeWithDefault }>(
    {
      mutationFn: ({ subjectName, mode }) => {
        const path = `config/${encodeURIComponent(subjectName)}`;
        return mode === 'DEFAULT'
          ? resetSchemaRegistrySetting(path, 'Failed to reset subject compatibility mode to default')
          : putSchemaRegistrySetting(path, { compatibility: mode }, 'Failed to update subject compatibility mode');
      },
      onSuccess: async (_, { subjectName }) => {
        await queryClient.invalidateQueries({
          queryKey: ['schemaRegistry', 'subjects', subjectName, 'details'],
          exact: false,
        });
      },
      onError: (error) => {
        const connectError = ConnectError.from(error);
        return formatToastErrorMessageGRPC({
          error: connectError,
          action: 'update',
          entity: 'subject compatibility mode',
        });
      },
    }
  );
};

export const useUpdateSubjectModeMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<unknown, Error, { subjectName: string; mode: SchemaRegistryModeWithDefault }>({
    mutationFn: ({ subjectName, mode }) => {
      const path = `mode/${encodeURIComponent(subjectName)}`;
      return mode === 'DEFAULT'
        ? resetSchemaRegistrySetting(path, 'Failed to reset subject mode to default')
        : putSchemaRegistrySetting(path, { mode }, 'Failed to update subject mode');
    },
    onSuccess: async (_, { subjectName }) => {
      await queryClient.invalidateQueries({
        queryKey: ['schemaRegistry', 'subjects', subjectName, 'details'],
        exact: false,
      });
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'update',
        entity: 'subject mode',
      });
    },
  });
};

export const useUpdateContextModeMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<unknown, Error, { contextName: string; mode: SchemaRegistryModeWithDefault }>({
    mutationFn: ({ contextName, mode }) => {
      const qualifiedName = `:${contextName}:`;
      const path = `mode/${encodeURIComponent(qualifiedName)}`;
      return mode === 'DEFAULT'
        ? resetSchemaRegistrySetting(path, 'Failed to reset context mode to default')
        : putSchemaRegistrySetting(path, { mode }, 'Failed to update context mode');
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['schemaRegistry', 'contexts'], exact: false });
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'update',
        entity: 'context mode',
      });
    },
  });
};

export const useUpdateContextCompatibilityMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<unknown, Error, { contextName: string; mode: SchemaRegistryCompatibilityModeWithDefault }>(
    {
      mutationFn: ({ contextName, mode }) => {
        const qualifiedName = `:${contextName}:`;
        const path = `config/${encodeURIComponent(qualifiedName)}`;
        return mode === 'DEFAULT'
          ? resetSchemaRegistrySetting(path, 'Failed to reset context compatibility mode to default')
          : putSchemaRegistrySetting(path, { compatibility: mode }, 'Failed to update context compatibility mode');
      },
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: ['schemaRegistry', 'contexts'], exact: false });
      },
      onError: (error) => {
        const connectError = ConnectError.from(error);
        return formatToastErrorMessageGRPC({
          error: connectError,
          action: 'update',
          entity: 'context compatibility mode',
        });
      },
    }
  );
};

export const useDeleteSchemaSubjectMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<void, Error, { subjectName: string; permanent: boolean }>({
    mutationFn: async ({ subjectName, permanent }) => {
      await api.deleteSchemaSubject(subjectName, permanent);
    },
    onSuccess: async () => {
      // Only invalidate subjects list, not mode/compatibility
      await queryClient.invalidateQueries({ queryKey: ['schemaRegistry', 'subjects'], exact: false });
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'delete',
        entity: 'schema subject',
      });
    },
  });
};

export const useSchemaTypesQuery = () =>
  useTanstackQuery<string[]>({
    queryKey: ['schemaRegistry', 'types'],
    queryFn: async () => {
      const response = await fetch(`${config.restBasePath}/schema-registry/schemas/types`, {
        method: 'GET',
        headers: {
          ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
        },
      });

      if (!response.ok) {
        throw new Error('Failed to fetch schema types');
      }

      return schemaTypesResponseSchema.parse(await response.json()).schemaTypes ?? [];
    },
    refetchOnMount: true,
  });

export const useCreateSchemaMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<
    { id: number },
    Error,
    {
      subjectName: string;
      schemaType: string;
      schema: string;
      references: { name: string; subject: string; version: number }[];
    }
  >({
    mutationFn: async ({ subjectName, schemaType, schema, references }) => {
      const response = await fetch(
        `${config.restBasePath}/schema-registry/subjects/${encodeURIComponent(subjectName)}/versions`,
        {
          method: 'POST',
          headers: {
            ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            schemaType,
            schema,
            references,
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to create schema');
      }

      return createdSchemaSchema.parse(await response.json());
    },
    onSuccess: async (_, { subjectName }) => {
      await queryClient.invalidateQueries({ queryKey: ['schemaRegistry', 'subjects'], exact: false });
      await queryClient.invalidateQueries({
        queryKey: ['schemaRegistry', 'subjects', subjectName, 'details'],
        exact: false,
      });
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'create',
        entity: 'schema',
      });
    },
  });
};

export const useValidateSchemaMutation = () =>
  useTanstackMutation<
    {
      isValid: boolean;
      parsingError?: string;
      compatibility: { isCompatible: boolean };
    },
    Error,
    {
      subjectName: string;
      version: string | number;
      schemaType: string;
      schema: string;
      references: { name: string; subject: string; version: number }[];
    }
  >({
    mutationFn: async ({ subjectName, version, schemaType, schema, references }) => {
      const response = await fetch(
        `${config.restBasePath}/schema-registry/subjects/${encodeURIComponent(subjectName)}/versions/${version}/validate`,
        {
          method: 'POST',
          headers: {
            ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            schemaType,
            schema,
            references,
          }),
        }
      );

      if (!response.ok) {
        const error = await response.text();
        return {
          compatibility: { isCompatible: false },
          isValid: false,
          parsingError: error,
        };
      }

      return schemaValidationSchema.parse(await response.json());
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'validate',
        entity: 'schema',
      });
    },
  });

export const useSchemaReferencedByQuery = (subjectName: string, version: number, options?: { enabled?: boolean }) => {
  return useTanstackQuery<{ schemaId: number; error?: string; usages: { subject: string; version: number }[] }[]>({
    queryKey: ['schemaRegistry', 'subjects', subjectName, 'versions', version, 'referencedby'],
    queryFn: async () => {
      const response = await fetch(
        `${config.restBasePath}/schema-registry/subjects/${encodeURIComponent(subjectName)}/versions/${version}/referencedby`,
        {
          method: 'GET',
          headers: {
            ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
          },
        }
      );

      if (!response.ok) {
        throw new Error(`Failed to fetch schema references for ${subjectName} version ${version}`);
      }

      const data = referencedBySchema.parse(await response.json());

      // Filter out entries with errors
      return data.filter((ref: { error?: string }) => !isNonEmptyString(ref.error));
    },
    staleTime: STALE_TIME_MEDIUM,
    refetchOnMount: true,
    enabled: options?.enabled !== false,
  });
};

export const useDeleteSchemaVersionMutation = () => {
  const queryClient = useQueryClient();

  return useTanstackMutation<void, Error, { subjectName: string; version: 'latest' | number; permanent: boolean }>({
    mutationFn: async ({ subjectName, version, permanent }) => {
      const response = await fetch(
        `${config.restBasePath}/schema-registry/subjects/${encodeURIComponent(subjectName)}/versions/${encodeURIComponent(version)}?permanent=${permanent ? 'true' : 'false'}`,
        {
          method: 'DELETE',
          headers: {
            ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to delete schema version');
      }
    },
    onSuccess: async (_, { subjectName }) => {
      await queryClient.invalidateQueries({ queryKey: ['schemaRegistry', 'subjects'], exact: false });
      await queryClient.invalidateQueries({
        queryKey: ['schemaRegistry', 'subjects', subjectName, 'details'],
        exact: false,
      });
    },
    onError: (error) => {
      const connectError = ConnectError.from(error);
      return formatToastErrorMessageGRPC({
        error: connectError,
        action: 'delete',
        entity: 'schema version',
      });
    },
  });
};

async function fetchSchemaUsagesById(schemaId: number): Promise<SchemaVersion[]> {
  const response = await config.fetch(`${config.restBasePath}/schema-registry/schemas/ids/${schemaId}/versions`, {
    method: 'GET',
    headers: {
      ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
    },
  });

  if (!response.ok) {
    // 404 means the schema ID doesn't exist, return empty array
    if (response.status === 404) {
      return [];
    }
    throw new Error(`Failed to fetch schema usages for schema ID ${schemaId}`);
  }

  return parseRegistryUsages(await response.json());
}

async function fetchSchemaUsagesByGuid(guid: string): Promise<SchemaVersion[]> {
  const response = await config.fetch(`${config.restBasePath}/schema-registry/schemas/guids/${guid}/versions`, {
    method: 'GET',
    headers: {
      ...(isNonEmptyString(config.jwt) && { Authorization: `Bearer ${config.jwt}` }),
    },
  });

  if (!response.ok) {
    // 404 means the schema registry has no schema GUIDs, so nothing matches
    if (response.status === 404) {
      return [];
    }
    throw new Error(`Failed to fetch schema usages for schema GUID ${guid}`);
  }

  return parseRegistryUsages(await response.json());
}

export const useSchemaUsagesByGuidQuery = (guid: string | null) =>
  useTanstackQuery<SchemaVersion[]>({
    queryKey: ['schemaRegistry', 'schemas', 'guids', guid, 'versions'],
    queryFn: async () => (guid === null ? [] : await fetchSchemaUsagesByGuid(guid)),
    staleTime: STALE_TIME_MEDIUM,
    enabled: guid !== null,
  });

export const useSchemaUsagesByIdQuery = (schemaId: number | null) =>
  useTanstackQuery<SchemaVersion[]>({
    queryKey: ['schemaRegistry', 'schemas', 'ids', schemaId, 'versions'],
    queryFn: async () => (schemaId === null ? [] : await fetchSchemaUsagesById(schemaId)),
    staleTime: STALE_TIME_MEDIUM,
    enabled: schemaId !== null,
  });
